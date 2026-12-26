"""轻量级 TF-IDF 向量检索器，作为 BM25 关键词检索的语义补充

设计目标：
  - 纯 Python 实现，无需额外依赖（无 numpy/sklearn）
  - TF-IDF 向量化 + 余弦相似度匹配
  - 支持磁盘缓存，与 BM25 缓存机制对齐
  - 中文 bigram 双字分词 + 英文按词分词，覆盖中英文混合文档

与 BM25 的互补关系：
  - BM25 擅长关键词精确匹配（bigram + 整词术语）
  - TF-IDF 擅长捕捉词频分布的语义相似性（向量空间模型）
  - 混合检索时 BM25 权重 0.6（精确匹配优先），TF-IDF 权重 0.4（语义补充）
"""

import math
import os
import pickle
import re
import threading
from collections import Counter, defaultdict
from pathlib import Path

_plugin_root = str(Path(__file__).parent.parent.resolve())
import sys

if _plugin_root not in sys.path:
    sys.path.insert(0, _plugin_root)

from 后端.日志配置 import 获取日志器

logger = 获取日志器("向量检索器")


# ComfyUI 整词术语词典：用于精确分词（与 BM25 保持一致，避免重要术语被切碎）
COMFYUI_TERMS = (
    "自定义节点", "输入类型", "输出类型", "返回类型",
    "潜空间", "隐空间", "采样器", "取样器", "加载器",
    "服务端", "界面", "工作流", "提示词", "脚手架", "项目结构",
    "图像", "图片", "模型", "流程", "节点",
    "INPUT_TYPES", "RETURN_TYPES", "KSampler", "CONDITIONING",
)

# 分词器版本：变更分词逻辑时递增，用于失效旧 pickle 缓存（P2-13）
TOKENIZER_VERSION = 2


def 分词(text: str) -> list:
    """中英文混合分词（BM25 与 TF-IDF 共用）

    英文：按空格和标点分词，转小写
    中文：bigram 双字分词（P2-13：降低单字噪音），无 bigram 时（单字输入）回退逐字
    ComfyUI 术语：整词匹配，避免重要术语被切碎
    """
    if not text:
        return []
    text_lower = text.lower()
    tokens = re.findall(r'[a-zA-Z_][a-zA-Z0-9_]*', text_lower)
    chinese_chars = re.findall(r'[\u4e00-\u9fff]', text)
    if len(chinese_chars) >= 2:
        tokens.extend(chinese_chars[i] + chinese_chars[i + 1]
                      for i in range(len(chinese_chars) - 1))
    else:
        tokens.extend(chinese_chars)
    for term in COMFYUI_TERMS:
        term_lower = term.lower()
        if term_lower in text_lower:
            tokens.append(term_lower)
    return tokens


def 原子写Pkl(cache_path: Path, data):
    """原子写入 pickle 缓存：同目录唯一临时文件 → fsync → os.replace"""
    tmp_path = cache_path.with_name(
        f".{cache_path.name}.{os.getpid()}.{threading.get_ident()}.tmp"
    )
    try:
        with open(tmp_path, "wb") as f:
            pickle.dump(data, f, protocol=pickle.HIGHEST_PROTOCOL)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, cache_path)
    finally:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass


class TFIDF检索器:
    """轻量级 TF-IDF 向量检索，作为 BM25 的语义补充

    使用 TF-IDF 加权 + 余弦相似度进行文档匹配，
    与 BM25 的关键词精确匹配形成互补。

    文档格式与 BM25Index 一致：(doc_id, title, content) 三元组。
    """

    def __init__(self):
        self.documents = []          # 文档列表 [(doc_id, title, content)]
        self.idf_weights = {}        # IDF 权重 {词: idf值}
        self.doc_vectors = []        # 文档 TF-IDF 向量 [dict{词: 权重}]
        self.doc_norms = []          # 文档向量 L2 范数
        self._built = False

    def build_index(self, 文件列表: list, cache_path: Path = None):
        """构建 TF-IDF 索引

        Args:
            文件列表: [(doc_id, title, content), ...] 与 BM25 文档格式一致
            cache_path: 缓存文件路径（可选，传入则支持磁盘缓存）

        Returns:
            bool: True=命中磁盘缓存直接加载；False=实际重新构建
        """
        # 尝试从缓存加载
        if cache_path is not None:
            try:
                with open(cache_path, "rb") as f:
                    cache_data = pickle.load(f)
                if cache_data.get("tokenizer_version") != TOKENIZER_VERSION:
                    raise KeyError(
                        f"分词器版本不匹配（缓存 {cache_data.get('tokenizer_version')} ≠ 当前 {TOKENIZER_VERSION}）"
                    )
                self.documents = cache_data["documents"]
                self.idf_weights = cache_data["idf_weights"]
                self.doc_vectors = cache_data["doc_vectors"]
                self.doc_norms = cache_data["doc_norms"]
                self._built = True
                logger.info(f"TF-IDF 索引从缓存加载: {cache_path.name}")
                return True
            except FileNotFoundError:
                logger.debug(f"TF-IDF 缓存不存在，构建新索引: {cache_path.name}")
            except KeyError as e:
                logger.info(f"TF-IDF 缓存格式/版本变化，重新构建: {e}")
            except (OSError, pickle.UnpicklingError, EOFError) as e:
                logger.warning(f"TF-IDF 缓存加载失败，重新构建: {e}")

        self.documents = 文件列表

        if not 文件列表:
            self._built = True
            return False

        # 1. 分词（标题权重加倍，与 BM25 策略一致）
        doc_tokens = []
        for doc_id, title, content in 文件列表:
            full_text = f"{title} {title} {content}"
            doc_tokens.append(分词(full_text))

        # 2. 计算 IDF
        doc_count = len(文件列表)
        df = defaultdict(int)  # 文档频率
        for tokens in doc_tokens:
            unique_tokens = set(tokens)
            for token in unique_tokens:
                df[token] += 1

        for token, freq in df.items():
            self.idf_weights[token] = math.log((doc_count + 1) / (freq + 1)) + 1

        # 3. 计算每个文档的 TF-IDF 向量
        self.doc_vectors = []
        self.doc_norms = []
        for tokens in doc_tokens:
            tf = Counter(tokens)
            vector = {}
            token_count = len(tokens) if tokens else 1
            for token, count in tf.items():
                tf_weight = count / token_count
                vector[token] = tf_weight * self.idf_weights.get(token, 0)

            # L2 范数
            norm = math.sqrt(sum(w ** 2 for w in vector.values())) or 1.0
            self.doc_vectors.append(vector)
            self.doc_norms.append(norm)

        self._built = True
        logger.info(
            f"TF-IDF 索引构建完成: {doc_count} 篇文档, "
            f"词汇表 {len(self.idf_weights)} 词"
        )

        # 保存缓存
        if cache_path is not None:
            try:
                cache_path.parent.mkdir(parents=True, exist_ok=True)
                原子写Pkl(cache_path, {
                    "tokenizer_version": TOKENIZER_VERSION,
                    "documents": self.documents,
                    "idf_weights": self.idf_weights,
                    "doc_vectors": self.doc_vectors,
                    "doc_norms": self.doc_norms,
                })
                logger.info(f"TF-IDF 索引已缓存到: {cache_path.name}")
            except (OSError, pickle.PicklingError) as e:
                logger.warning(f"TF-IDF 索引缓存保存失败: {e}")

        return False

    def search(self, query: str, top_k: int = 5) -> list:
        """搜索查询，返回 [(doc_id, title, 相似度分数, snippet), ...]

        使用余弦相似度进行匹配，分数范围 [0, 1]。
        仅计算与查询有共同词的文档（优化性能）。
        """
        if not self._built or not self.documents:
            return []

        # 查询向量化
        query_tokens = 分词(query)
        if not query_tokens:
            return []

        query_tf = Counter(query_tokens)
        query_vector = {}
        for token, count in query_tf.items():
            tf_weight = count / len(query_tokens)
            idf = self.idf_weights.get(
                token, math.log((len(self.documents) + 1) / 1) + 1
            )
            query_vector[token] = tf_weight * idf

        query_norm = math.sqrt(sum(w ** 2 for w in query_vector.values())) or 1.0

        # 计算余弦相似度
        scores = []
        for i, doc_vec in enumerate(self.doc_vectors):
            # 点积（仅遍历查询向量中的词，优化性能）
            dot_product = sum(
                query_vector.get(token, 0) * doc_vec.get(token, 0)
                for token in query_vector
            )
            if dot_product == 0:
                continue
            # 余弦相似度
            cosine_sim = dot_product / (query_norm * self.doc_norms[i])
            doc_id, title, content = self.documents[i]
            scores.append((doc_id, title, cosine_sim, content or ""))

        # 按相似度排序并返回 top_k
        scores.sort(key=lambda x: x[2], reverse=True)
        return scores[:top_k]
