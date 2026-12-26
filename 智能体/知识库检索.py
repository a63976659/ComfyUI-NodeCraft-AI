"""
知识库检索模块 — 提供 BM25 和 TFIDF 双引擎检索能力

检索层次：BM25（精确关键词） + TF-IDF（语义补充）混合排序

BM25/TFIDF 选择标准：
- BM25：适用于精确关键词匹配，速度快，适合短查询
- TFIDF：适用于语义相似度匹配，覆盖更广

版本签名失效策略：
- 基于知识库文件内容的哈希签名
- 文件内容变化时自动失效缓存，触发重建索引
"""
import hashlib
import math
import pickle
import re
import sys
import threading
import time
from functools import lru_cache
from pathlib import Path

_plugin_root = str(Path(__file__).parent.parent.resolve())
if _plugin_root not in sys.path:
    sys.path.insert(0, _plugin_root)
from 后端.日志配置 import 获取日志器
from 后端.系统环境映射 import get_plugin_root
from 智能体.向量检索器 import COMFYUI_TERMS, TFIDF检索器, TOKENIZER_VERSION, 分词, 原子写Pkl
from 智能体.知识库装配 import 列出任务文档

logger = 获取日志器("知识库检索")


# ─── ComfyUI 同义词表与术语词典（模块常量） ──────────────

# 同义词映射（双向扩展）：用于查询时自动扩充等价关键词
# 中文键服务中文查询扩英文术语；英文键服务英文对话扩中文正文词（知识库正文为中文）
# 注意：_扩展查询 只取每条前 2 个同义词，最重要的词放前面
SYNONYMS = {
    # ── 中文 → 英文术语 ──
    "自定义节点": ["custom node", "custom_node", "节点"],
    "custom node": ["自定义节点", "custom_node", "节点"],
    "输入": ["input", "INPUT_TYPES", "输入类型"],
    "输出": ["output", "RETURN_TYPES", "输出类型", "返回类型"],
    "工作流": ["workflow", "流程"],
    "模型": ["model", "MODEL", "checkpoint"],
    "图片": ["image", "IMAGE", "图像"],
    "潜空间": ["latent", "LATENT", "隐空间"],
    "条件": ["conditioning", "CONDITIONING", "提示词"],
    "采样器": ["sampler", "KSampler", "取样器"],
    "加载器": ["loader", "加载", "load"],
    "前端": ["frontend", "widget", "UI", "界面"],
    "后端": ["backend", "server", "服务端"],
    "迁移": ["migration", "migrate", "升级", "v1到v3"],
    "脚手架": ["scaffold", "模板", "template", "项目结构"],
    # ── 英文口语 → 中文（UI 与排版）──
    "layout": ["排版", "布局"],
    "panel": ["面板", "界面"],
    "overlap": ["叠压", "重叠"],
    "widget": ["控件", "面板"],
    "slider": ["滑块", "控件"],
    "textarea": ["文本框", "多行"],
    "multiline": ["多行", "文本框"],
    "dropdown": ["下拉框", "COMBO"],
    "checkbox": ["复选框", "勾选"],
    "button": ["按钮"],
    "dialog": ["对话框", "弹窗"],
    "popup": ["弹窗", "对话框"],
    "sidebar": ["侧边栏"],
    "menu": ["菜单", "顶部菜单"],
    "toolbar": ["工具栏"],
    "status bar": ["状态栏"],
    "statusbar": ["状态栏"],
    "settings": ["设置", "设置面板"],
    "shortcut": ["快捷键"],
    "hotkey": ["快捷键"],
    "canvas": ["画布", "绘制"],
    "hidden": ["隐藏"],
    "hide": ["隐藏"],
    "preview": ["预览"],
    "tooltip": ["提示"],
    "drag": ["拖拽"],
    "click": ["点击"],
    "scroll": ["滚动"],
    "resize": ["尺寸", "高度"],
    "height": ["高度"],
    "width": ["宽度"],
    "align": ["对齐"],
    "style": ["样式"],
    "color": ["颜色"],
    "theme": ["主题"],
    "font": ["字体"],
    "background": ["背景"],
    "render": ["渲染", "绘制"],
    "draw": ["绘制"],
    # ── 英文口语 → 中文（节点开发）──
    "node": ["节点"],
    "input": ["输入"],
    "output": ["输出"],
    "image": ["图片", "图像"],
    "mask": ["遮罩", "MASK"],
    "model": ["模型"],
    "loader": ["加载器", "加载"],
    "load": ["加载"],
    "save": ["保存"],
    "register": ["注册"],
    "template": ["模板"],
    "example": ["示例"],
    "category": ["分类", "CATEGORY"],
    "slot": ["插槽", "输入"],
    "connect": ["连接"],
    "event": ["事件", "监听"],
    "listener": ["监听"],
    "callback": ["回调"],
    "execute": ["执行"],
    "frontend": ["前端", "界面"],
    "backend": ["后端", "服务端"],
    "api": ["接口"],
    "route": ["路由", "接口"],
    "endpoint": ["接口", "路由"],
    "workflow": ["工作流", "流程"],
    "package": ["打包"],
    "packaging": ["打包"],
    "publish": ["发布"],
    "install": ["安装"],
    # ── 英文口语 → 中文（问题排查与优化）──
    "error": ["报错", "错误"],
    "bug": ["问题", "报错"],
    "fix": ["修复"],
    "crash": ["崩溃", "报错"],
    "debug": ["调试", "排查"],
    "test": ["测试"],
    "performance": ["性能", "优化"],
    "slow": ["性能", "卡顿"],
    "optimize": ["优化"],
    "memory": ["内存", "显存"],
    "vram": ["显存"],
    "gpu": ["显存", "GPU"],
    "cache": ["缓存"],
    "refresh": ["刷新"],
    "update": ["更新"],
}

def _扩展查询(query: str) -> str:
    """将查询中的关键词扩展为同义词（O(n) 时间，n 为同义词表大小）

    取每条命中条目的前 2 个同义词追加，避免膨胀过大。
    纯英文键按整词边界匹配，避免 "tab" 误命中 "stable" 这类子串误扩展；
    含中文的键保持子串匹配（中文无词边界）。
    """
    if not query:
        return query
    query_lower = query.lower()
    expanded_terms = [query]
    for term, synonyms in SYNONYMS.items():
        term_lower = term.lower()
        if term_lower.isascii():
            if not re.search(
                r'(?<![a-z0-9_])' + re.escape(term_lower) + r'(?![a-z0-9_])',
                query_lower,
            ):
                continue
        elif term_lower not in query_lower:
            continue
        expanded_terms.extend(synonyms[:2])
    return " ".join(expanded_terms)


# ─── BM25 检索引擎 ───────────────────────────────────────

class BM25Index:
    """轻量级 BM25 检索引擎（纯 Python 实现）"""

    def __init__(self, k1=1.5, b=0.75):
        self.k1 = k1
        self.b = b
        self.documents = []      # [(doc_id, title, content)]
        self.doc_freqs = {}      # term -> document frequency
        self.doc_lengths = []    # 每个文档的词数
        self.avg_doc_length = 0
        self.inverted_index = {} # term -> [(doc_idx, term_freq)]
        self._indexed = False

    def add_document(self, doc_id, title, content):
        """添加文档到索引"""
        self.documents.append((doc_id, title, content))
        self._indexed = False

    def build_index(self, cache_path=None):
        """构建倒排索引（支持磁盘缓存）

        Returns:
            bool: True=命中磁盘缓存直接加载；False=实际重新构建
        """
        # 尝试从缓存加载
        if cache_path is not None:
            try:
                with open(cache_path, "rb") as f:
                    cache_data = pickle.load(f)
                # 分词器版本不匹配时主动失效，走下方既有重建路径（P2-13）
                if cache_data.get("tokenizer_version") != TOKENIZER_VERSION:
                    raise KeyError(
                        f"tokenizer_version 不匹配: "
                        f"{cache_data.get('tokenizer_version')} != {TOKENIZER_VERSION}"
                    )
                self.documents = cache_data["documents"]
                self.inverted_index = cache_data["inverted_index"]
                self.doc_freqs = cache_data["doc_freqs"]
                self.doc_lengths = cache_data["doc_lengths"]
                self.avg_doc_length = cache_data["avg_doc_length"]
                self._indexed = True
                logger.info(f"BM25 索引从缓存加载: {cache_path.name}")
                return True
            except FileNotFoundError:
                logger.debug(f"BM25 缓存不存在，构建新索引: {cache_path.name}")
            except KeyError as e:
                logger.info(f"BM25 缓存格式/版本变化，重新构建: {e}")
            except (OSError, pickle.UnpicklingError, EOFError) as e:
                logger.warning(f"BM25 缓存加载失败，重新构建: {e}")

        self.inverted_index = {}
        self.doc_freqs = {}
        self.doc_lengths = []

        for doc_idx, (doc_id, title, content) in enumerate(self.documents):
            # 标题权重加倍：将标题重复拼接以提升标题中词汇的权重
            full_text = f"{title} {title} {content}"
            tokens = 分词(full_text)
            self.doc_lengths.append(len(tokens))

            # 统计当前文档中每个term的词频
            term_freqs = {}
            for token in tokens:
                term_freqs[token] = term_freqs.get(token, 0) + 1

            # 更新倒排索引和文档频率
            for term, freq in term_freqs.items():
                if term not in self.inverted_index:
                    self.inverted_index[term] = []
                self.inverted_index[term].append((doc_idx, freq))
                self.doc_freqs[term] = self.doc_freqs.get(term, 0) + 1

        total_length = sum(self.doc_lengths) if self.doc_lengths else 0
        self.avg_doc_length = total_length / len(self.documents) if self.documents else 0
        self._indexed = True

        # 保存缓存
        if cache_path is not None:
            try:
                cache_path.parent.mkdir(parents=True, exist_ok=True)
                cache_data = {
                    "tokenizer_version": TOKENIZER_VERSION,
                    "documents": self.documents,
                    "inverted_index": self.inverted_index,
                    "doc_freqs": self.doc_freqs,
                    "doc_lengths": self.doc_lengths,
                    "avg_doc_length": self.avg_doc_length,
                }
                原子写Pkl(cache_path, cache_data)
                logger.info(f"BM25 索引已缓存到: {cache_path.name}")
            except (OSError, pickle.PicklingError) as e:
                logger.warning(f"BM25 索引缓存保存失败: {e}")

        return False

    def search(self, query, top_k=3, min_score=1.0):
        """
        检索最相关的文档

        Args:
            query: 查询字符串
            top_k: 返回最多几条结果
            min_score: 最低相关度阈值

        Returns:
            [(doc_id, title, score, content_snippet)] 列表
        """
        if not self._indexed:
            self.build_index()

        if not self.documents:
            return []

        query_tokens = 分词(query)
        if not query_tokens:
            return []

        # 按倒排表直接累积各文档 BM25 得分：O(查询词数 × postings)
        scores = {}
        n_docs = len(self.documents)
        avg_len = self.avg_doc_length or 1.0
        for term in query_tokens:
            postings = self.inverted_index.get(term)
            if not postings:
                continue
            df = self.doc_freqs[term]
            idf = math.log((n_docs - df + 0.5) / (df + 0.5) + 1.0)
            for doc_idx, tf in postings:
                doc_len = self.doc_lengths[doc_idx]
                tf_norm = (tf * (self.k1 + 1)) / (
                    tf + self.k1 * (1 - self.b + self.b * doc_len / avg_len)
                )
                scores[doc_idx] = scores.get(doc_idx, 0.0) + idf * tf_norm

        ranked = [(doc_idx, score) for doc_idx, score in scores.items() if score >= min_score]
        ranked.sort(key=lambda x: x[1], reverse=True)

        # 返回 top_k 结果
        _SNIPPET_SIZE = 1000  # 普通 snippet 长度，保留更多上下文
        results = []
        for rank, (doc_idx, score) in enumerate(ranked[:top_k]):
            doc_id, title, content = self.documents[doc_idx]
            content = content or ""  # 防御空内容
            # 高相关性返回 chunk 全文（条件放宽）：
            #   - top-1 结果且得分 > 5（最相关命中通常应返回全文）
            #   - 或得分 > 10 且内容不超过 3000 字符
            if (rank == 0 and score > 5) or (score > 10 and len(content) < 3000):
                snippet = content
            else:
                snippet = content[:_SNIPPET_SIZE].strip()
                if len(content) > _SNIPPET_SIZE:
                    snippet += "\n...[更多内容已省略]"
            results.append((doc_id, title, score, snippet))

        return results


# ─── 知识库索引单例（lazy init） ────────────────────────────

_bm25_instances: dict = {"develop": None, "optimize": None, "visualize": None}
_tfidf_instances: dict = {"develop": None, "optimize": None, "visualize": None}
# 已确认无文档的 Tab 集合（哨兵：避免每次查询都触发空索引构建）
_无文档Tab: set = set()

# 索引并发保护：按 Tab 双检锁；失效操作按顺序获取全部 Tab 锁
_索引锁管理锁 = threading.Lock()
_索引锁表: dict = {}


def _获取索引锁(tab: str) -> threading.RLock:
    with _索引锁管理锁:
        lock = _索引锁表.get(tab)
        if lock is None:
            lock = threading.RLock()
            _索引锁表[tab] = lock
        return lock


def _获取全部索引锁():
    """按 Tab 排序获取全部索引锁，避免失效与构建并发交叉"""
    tabs = sorted(set(_索引锁表) | set(_bm25_instances) | set(_tfidf_instances))
    return [_获取索引锁(tab) for tab in tabs]


# Tab → 旧目录布局文件夹映射（前端传逻辑标识符，后端映射到落盘目录）
# 新布局由 资料目录.json 清单驱动（任务片段 + 条件片段）；旧目录存在时一并纳入索引，
# 兼容旧版知识库与用户放在 Tab 子目录下的自定义文档
TAB_FOLDER_MAP = {
    "develop": "开发插件",
    "optimize": "优化插件",
    "visualize": "功能可视化",
}


def _split_markdown_sections(content: str, max_chars: int = 1200) -> list:
    """将 Markdown 文本按 ATX 标题切分为段落块

    每个段落块包含其标题行与后续正文；过长段落按 max_chars 二次切分，
    避免单块过大稀释检索权重。返回 [(section_title, section_text), ...]
    """
    if not content or not content.strip():
        return []
    heading_re = re.compile(r'^(#{1,6})\s+(.*)$')
    sections = []
    current_title = ""
    current_lines = []

    def _append(title, lines):
        text = "\n".join(lines).strip()
        if not text:
            return
        if len(text) > max_chars:
            for i in range(0, len(text), max_chars):
                chunk = text[i:i + max_chars]
                if chunk.strip():
                    sections.append((title, chunk))
        else:
            sections.append((title, text))

    for line in content.split("\n"):
        m = heading_re.match(line)
        if m:
            _append(current_title, current_lines)
            current_title = m.group(2).strip()
            current_lines = [line]
        else:
            current_lines.append(line)
    _append(current_title, current_lines)
    return sections


def _本地知识库文件(tab: str) -> list:
    """返回指定 Tab 需要纳入检索索引的知识库 Markdown 文件 [(相对路径, Path), ...]

    清单驱动：任务片段 + 任务类型包含该 Tab 的条件片段（含该 Tab 可用的全部专项文档）。
    兼容旧目录布局：知识库/{开发插件|优化插件|功能可视化}/ 下的 Markdown 一并纳入
    （旧版知识库 / 用户自定义知识文档仍可被检索）。
    """
    根目录 = Path(get_plugin_root()) / "知识库"
    文件 = []
    已见 = set()
    try:
        rels = 列出任务文档(tab, str(根目录))
    except (FileNotFoundError, ValueError) as e:
        logger.debug(f"读取知识库清单失败，回退旧目录布局: {e}")
        rels = []
    for rel in rels:
        path = 根目录 / rel
        if path.is_file() and rel not in 已见:
            已见.add(rel)
            文件.append((rel, path))
    文件夹名 = TAB_FOLDER_MAP.get(tab)
    if 文件夹名:
        旧目录 = 根目录 / 文件夹名
        if 旧目录.exists():
            for md_file in sorted(旧目录.rglob("*.md")):
                if md_file.name.startswith("."):
                    continue
                rel = md_file.relative_to(根目录).as_posix()
                if rel in 已见:
                    continue
                已见.add(rel)
                文件.append((rel, md_file))
    return 文件


def _generate_index_signature(tab: str) -> str:
    """基于本地知识库 Markdown 文件生成索引内容签名（相对路径 + mtime + size）。"""
    h = hashlib.sha256()

    # 知识库清单 + 当前 Tab 的 Markdown 片段签名
    kb_root = Path(get_plugin_root()) / "知识库"
    manifest_path = kb_root / "资料目录.json"
    if manifest_path.is_file():
        try:
            h.update(b"manifest")
            h.update(manifest_path.read_bytes())
        except OSError:
            h.update(str(int(manifest_path.stat().st_mtime)).encode())
    for rel, f in _本地知识库文件(tab):
        try:
            st = f.stat()
            h.update(rel.encode())
            h.update(str(int(st.st_mtime)).encode())
            h.update(str(st.st_size).encode())
        except OSError:
            h.update(rel.encode())

    return h.hexdigest()[:12]


def _加载知识库文档(tab: str) -> list:
    """加载指定 Tab 的知识库 Markdown 并切分为段落块

    文档来源见 _本地知识库文件（清单驱动 + 旧目录兼容）；每个 .md 文件按标题切分为
    多个段落块，doc_id 形如 kb://{相对路径}#{段落序号}，供 BM25/TF-IDF 索引共用。

    返回 [(doc_id, title, content), ...]
    """
    文档列表 = []
    for rel, md_file in _本地知识库文件(tab):
        try:
            content = md_file.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as e:
            logger.warning(f"加载知识库文档 {md_file} 失败: {e}")
            continue
        文件标题 = md_file.stem
        for idx, (section_title, section_text) in enumerate(_split_markdown_sections(content)):
            if section_title and section_title != 文件标题:
                标题 = f"{文件标题} - {section_title}"
            else:
                标题 = 文件标题
            doc_id = f"kb://{rel}#{idx}"
            文档列表.append((doc_id, 标题, section_text))
    return 文档列表



_签名缓存: dict = {}
_签名缓存TTL = 5.0
_签名缓存锁 = threading.Lock()


def _计算知识库版本签名(tab: str) -> str:
    """带 TTL 缓存的索引内容签名（与缓存文件名使用同一签名）"""
    now = time.monotonic()
    with _签名缓存锁:
        hit = _签名缓存.get(tab)
        if hit and now - hit[0] < _签名缓存TTL:
            return hit[1]
    try:
        sig = _generate_index_signature(tab)
    except Exception:
        return "unknown"
    with _签名缓存锁:
        _签名缓存[tab] = (now, sig)
    return sig


# 运行时版本签名缓存（Tab -> 签名），用于检测知识库变更
_运行时版本签名: dict = {}


def _检查索引版本(tab: str) -> None:
    """知识库文件变化时清空该 Tab 的索引与检索缓存"""
    try:
        当前签名 = _计算知识库版本签名(tab)
        缓存签名 = _运行时版本签名.get(tab)
        if 缓存签名 and 缓存签名 != 当前签名 and 当前签名 != "unknown":
            logger.info(f"[知识库] Tab {tab} 文件变更（{缓存签名} -> {当前签名}），重建索引")
            _bm25_instances[tab] = None
            _tfidf_instances[tab] = None
            _无文档Tab.discard(tab)
            _cached_bm25_search.cache_clear()
            _cached_tfidf_search.cache_clear()
        _运行时版本签名[tab] = 当前签名
    except Exception as e:
        logger.debug(f"[知识库] 版本签名检查异常（忽略）: {e}")


def _清理旧索引缓存(cache_dir: Path, tab: str, 当前缓存: Path) -> None:
    """删除同一 Tab 的旧索引缓存文件（保留当前缓存）"""
    try:
        if cache_dir.exists():
            for old_cache in cache_dir.glob(f"{tab}_*.pkl"):
                if old_cache != 当前缓存:
                    old_cache.unlink(missing_ok=True)
    except OSError as e:
        logger.debug(f"清理旧索引缓存失败（忽略）: {e}")


def _get_bm25_index(tab: str = "develop") -> "BM25Index":
    """获取或构建指定 Tab 的 BM25 索引（lazy init）

    索引清单登记的当前 Tab 知识库片段。
    无任何文档时跳过构建，返回 None。
    """
    with _获取索引锁(tab):
        _检查索引版本(tab)

        # 如果已构建，直接返回（失效由 invalidate_bm25_cache 触发）
        if _bm25_instances.get(tab) is not None:
            return _bm25_instances[tab]
        # 已确认无文档，不再重复构建
        if tab in _无文档Tab:
            return None

        # 构建新索引
        index = BM25Index()

        # 统一加载知识库文档（清单片段）
        文档列表 = _加载知识库文档(tab)
        if not 文档列表:
            logger.debug(f"[BM25] Tab {tab} 无文档，跳过索引构建")
            _无文档Tab.add(tab)
            return None

        for doc_id, doc_title, doc_content in 文档列表:
            index.add_document(doc_id, doc_title, doc_content)

        # 计算缓存路径：{知识库名}_{内容签名}.pkl，基于知识库内容签名精准失效
        cache_dir = Path(get_plugin_root()) / "数据" / "bm25_cache"
        cache_filename = f"{tab}_{_generate_index_signature(tab)}.pkl"
        cache_path = cache_dir / cache_filename

        try:
            命中缓存 = index.build_index(cache_path=cache_path)
            动作 = "就绪（缓存）" if 命中缓存 else "构建完成"
            logger.info(f"[BM25] Tab {tab} 索引{动作}，共 {len(文档列表)} 篇文档")
        except Exception as e:
            logger.warning(f"[BM25] Tab {tab} 索引构建失败: {e}")
            return None

        _清理旧索引缓存(cache_dir, tab, cache_path)

        _bm25_instances[tab] = index
        return _bm25_instances[tab]


def _get_tfidf_index(tab: str = "develop") -> "TFIDF检索器":
    """获取或构建指定 Tab 的 TF-IDF 索引（lazy init）

    索引清单登记的当前 Tab 知识库片段。
    无任何文档时跳过构建，返回 None。
    """
    with _获取索引锁(tab):
        _检查索引版本(tab)

        # 如果已构建，直接返回（失效由 invalidate_bm25_cache 触发）
        if _tfidf_instances.get(tab) is not None:
            return _tfidf_instances[tab]
        # 已确认无文档，不再重复构建
        if tab in _无文档Tab:
            return None

        index = TFIDF检索器()

        # 统一加载知识库文档（清单片段）
        文档列表 = _加载知识库文档(tab)
        if not 文档列表:
            logger.debug(f"[TF-IDF] Tab {tab} 无文档，跳过索引构建")
            _无文档Tab.add(tab)
            return None

        # 计算缓存路径：{知识库名}_{内容签名}.pkl，基于知识库内容签名精准失效
        cache_dir = Path(get_plugin_root()) / "数据" / "tfidf_cache"
        cache_filename = f"{tab}_{_generate_index_signature(tab)}.pkl"
        cache_path = cache_dir / cache_filename

        try:
            命中缓存 = index.build_index(文档列表, cache_path=cache_path)
            动作 = "就绪（缓存）" if 命中缓存 else "构建完成"
            logger.info(f"[TF-IDF] Tab {tab} 索引{动作}，共 {len(文档列表)} 篇文档")
        except Exception as e:
            logger.warning(f"[TF-IDF] Tab {tab} 索引构建失败: {e}")
            return None

        _清理旧索引缓存(cache_dir, tab, cache_path)

        _tfidf_instances[tab] = index
        return _tfidf_instances[tab]


def invalidate_bm25_cache():
    """清除所有 Tab 的 BM25 和 TF-IDF 索引及 LRU 缓存，使下次检索时重建索引

    调用时机：知识库内容发生新增、更新或删除后。
    """
    global _bm25_instances, _tfidf_instances, _无文档Tab
    locks = _获取全部索引锁()
    for lock in locks:
        lock.acquire()
    try:
        for key in _bm25_instances:
            _bm25_instances[key] = None
        for key in _tfidf_instances:
            _tfidf_instances[key] = None
        _无文档Tab.clear()
        _运行时版本签名.clear()
        with _签名缓存锁:
            _签名缓存.clear()
    finally:
        for lock in reversed(locks):
            lock.release()
    try:
        _cached_bm25_search.cache_clear()
    except (AttributeError, TypeError) as e:
        logger.debug(f"BM25 缓存清除失败（忽略）: {e}")
    try:
        _cached_tfidf_search.cache_clear()
    except (AttributeError, TypeError) as e:
        logger.debug(f"TF-IDF 缓存清除失败（忽略）: {e}")
    logger.info("BM25 和 TF-IDF 索引及缓存已清除，将在下次检索时重建")


@lru_cache(maxsize=256)
def _cached_bm25_search(query: str, tab: str = "develop", top_k: int = 3, min_score: float = 1.0):
    """
    带缓存的 BM25 检索（按 Tab 区分缓存 key）

    Returns:
        tuple of (doc_id, title, score, snippet) 元组；BM25 不可用时返回空元组
    """
    try:
        index = _get_bm25_index(tab)
        if index is None:
            return ()
        results = index.search(query, top_k=top_k, min_score=min_score)
        # lru_cache 需要返回可哈希类型，转为 tuple
        return tuple((doc_id, title, score, snippet) for doc_id, title, score, snippet in results)
    except Exception as e:
        logger.warning(f"BM25 检索失败，回退到空结果: {e}")
        return ()


@lru_cache(maxsize=256)
def _cached_tfidf_search(query: str, tab: str = "develop", top_k: int = 8):
    """带缓存的 TF-IDF 检索（按 Tab 区分缓存 key）

    Returns:
        tuple of (doc_id, title, score, snippet) 元组；TF-IDF 不可用时返回空元组
    """
    try:
        index = _get_tfidf_index(tab)
        if index is None:
            return ()
        results = index.search(query, top_k=top_k)
        return tuple((doc_id, title, score, snippet) for doc_id, title, score, snippet in results)
    except Exception as e:
        logger.warning(f"TF-IDF 检索失败，回退到空结果: {e}")
        return ()


def _merge_bm25_tfidf(bm25_results, tfidf_results):
    """混合 BM25 与 TF-IDF 检索结果

    加权策略：
      - BM25 分数归一化到 [0, 1]（除以最大分数）
      - TF-IDF 余弦相似度已在 [0, 1] 范围
      - 加权合并：final_score = 0.6 * bm25_norm + 0.4 * tfidf_score
      - BM25 权重更高（关键词精确匹配更重要），TF-IDF 作为语义补充
      - 混合得分 < 0.15 的低相关结果直接丢弃（避免弱相关内容撑大上下文）

    若 TF-IDF 结果为空，回退到纯 BM25 结果（保持原有分数）。
    """
    # 混合得分最低阈值（仅作用于加权合并分支；纯 BM25 回退已有 min_score 把关）
    _MIN_COMBINED_SCORE = 0.15

    if not bm25_results and not tfidf_results:
        return []

    # TF-IDF 为空时回退到纯 BM25（保持原始分数，不做归一化）
    if not tfidf_results:
        return list(bm25_results)

    # BM25 为空时使用纯 TF-IDF（余弦相似度已在 [0,1]，同样过滤低分）
    if not bm25_results:
        return [r for r in tfidf_results if r[2] >= _MIN_COMBINED_SCORE]

    # BM25 分数归一化
    max_bm25 = max(r[2] for r in bm25_results)
    if max_bm25 <= 0:
        max_bm25 = 1.0

    # 合并文档（以 doc_id 为键）
    merged = {}  # doc_id -> [doc_id, title, bm25_norm, tfidf_score, snippet]

    for doc_id, title, score, snippet in bm25_results:
        bm25_norm = score / max_bm25
        merged[doc_id] = [doc_id, title, bm25_norm, 0.0, snippet]

    for doc_id, title, score, snippet in tfidf_results:
        if doc_id in merged:
            merged[doc_id][3] = score
        else:
            merged[doc_id] = [doc_id, title, 0.0, score, snippet]

    # 加权合并并排序（低于阈值的弱相关结果直接丢弃）
    result = []
    for doc_id, title, bm25_norm, tfidf_score, snippet in merged.values():
        combined = 0.6 * bm25_norm + 0.4 * tfidf_score
        if combined < _MIN_COMBINED_SCORE:
            continue
        result.append((doc_id, title, combined, snippet))

    result.sort(key=lambda x: x[2], reverse=True)
    return result


def _提取重排关键词(query: str):
    """从原始查询中提取用于重排的关键词集合（≥2 字 中文片段 / ≥2 字 英文 token）"""
    keywords = set()
    for token in re.findall(r'[a-zA-Z_][a-zA-Z0-9_]+', query.lower()):
        keywords.add(token)
    for segment in re.findall(r'[\u4e00-\u9fff]+', query):
        if len(segment) >= 2:
            keywords.add(segment)
            # 也将整词术语加入（如"自定义节点"）
            for term in COMFYUI_TERMS:
                if term in segment:
                    keywords.add(term.lower())
    return keywords


# 流程/生命周期相关的查询关键词（用于触发结构化内容加分）
_LIFECYCLE_TERMS = {"生命周期", "执行流程", "执行顺序", "lifecycle", "flow", "workflow", "工作流"}

# 跨语言同义词（用于重排时英文查询匹配中文标题，反之亦然）
_RERANK_SYNONYMS = {
    "lifecycle": ["生命周期", "执行流程"],
    "生命周期": ["lifecycle"],
    "flow": ["流程", "执行流程"],
    "workflow": ["工作流", "流程"],
    "execute": ["执行"],
    "lazy": ["懒加载"],
    "懒加载": ["lazy", "check_lazy_status"],
    "layout": ["排版", "布局"],
    "panel": ["面板"],
    "overlap": ["叠压", "混排"],
    "widget": ["控件", "混排"],
    "settings": ["设置"],
    "frontend": ["前端"],
    "template": ["模板"],
    "node": ["节点"],
}

# 结构化内容模式（检测到这些模式表示 chunk 包含流程/步骤文档）
_STRUCT_PATTERNS = [
    (re.compile(r'[┌┐└┘│─╔╗╚╝║═▶←↑↓▼►◄]'), 2.5),   # ASCII 流程图
    (re.compile(r'(?:^|\n)\s*1\.\s+.+(?:\n\s*\d+\.\s+.+){2,}'), 2.0),  # 3+ 步编号序列
    (re.compile(r'\b(?:execute|validate_inputs|fingerprint_inputs|check_lazy_status)\b'), 1.0),  # 生命周期方法
]


def _rerank_results(query: str, results):
    """对 BM25 返回结果做二次排序：关键词匹配 + 结构化内容加权

    评分策略：
      1. 标题命中查询关键词：+1.0 / 词
      2. 内容关键词密度加权（避免大 chunk 因随手提及而虚高）
      3. 流程意图检测：当查询包含生命周期/流程相关词时，
         对包含 ASCII 流程图、编号步骤序列、生命周期方法名的 chunk 额外加分
    """
    keywords = _提取重排关键词(query)
    if not keywords:
        return list(results)

    # 检测查询是否为流程/生命周期意图
    query_lower = query.lower()
    is_lifecycle_query = any(term in query_lower for term in _LIFECYCLE_TERMS)

    # 扩展关键词的跨语言同义词（用于标题匹配）
    extended_kws = set(keywords)
    for kw in keywords:
        for syn in _RERANK_SYNONYMS.get(kw, []):
            extended_kws.add(syn.lower())

    reranked = []
    for doc_id, title, score, snippet in results:
        bonus = 0.0
        title_str = title or ""
        snippet_str = snippet or ""
        title_lower = title_str.lower()
        snippet_lower = snippet_str.lower()

        # 1. 标题命中：高权重，反映 chunk 主题（使用跨语言扩展词）
        for kw in extended_kws:
            if kw in title_lower:
                bonus += 1.0

        # 2. 内容命中：密度加权
        content_hits = sum(1 for kw in keywords if kw in snippet_lower)
        if content_hits > 0:
            content_kchars = max(len(snippet_str) / 1000, 1)
            density = content_hits / content_kchars
            bonus += min(density, 2.0)

        # 3. 流程意图 + 结构化内容加分
        if is_lifecycle_query:
            for pattern, struct_bonus in _STRUCT_PATTERNS:
                if pattern.search(snippet_str):
                    bonus += struct_bonus
            # 标题包含生命周期相关词时额外加分（确保流程文档排名靠前）
            for term in _LIFECYCLE_TERMS:
                if term in title_lower:
                    bonus += 1.5
                    break

        reranked.append((doc_id, title, score + bonus, snippet))
    reranked.sort(key=lambda x: x[2], reverse=True)
    return reranked
