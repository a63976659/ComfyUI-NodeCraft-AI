"""
知识库片段装配 — 清单驱动的片段加载器

把「目录/条件」与「正文」分离：知识库根目录 `资料目录.json` 只登记任务片段与条件片段，
加载器按当前任务类型与需求触发词装配最小相关片段，正文文档保持独立可维护。

- 任务片段：按任务类型必选，加载顺序即拼接顺序
- 条件片段：可带任务类型限制、触发词、默认、排除触发词
- 重复路径只加载一次；所有路径 realpath 校验必须落在知识库根目录内
- 字符预算内拼接：超预算片段尾部截断并标注，预算耗尽后的片段标注未加载
"""
import json
import os

from 后端.日志配置 import 获取日志器
from 后端.系统环境映射 import get_plugin_root

logger = 获取日志器("知识库装配")

# 单次装配的字符预算：控制进入上下文的知识库片段长度，避免挤占对话与文件上下文
CHAR_BUDGET = 20000
MANIFEST_NAME = "资料目录.json"


def 默认知识库根目录() -> str:
    return os.path.join(get_plugin_root(), "知识库")


def 读取清单(根目录: str = None) -> dict:
    """读取 资料目录.json；清单缺失或 JSON 格式错误抛出中文异常"""
    根目录 = 根目录 or 默认知识库根目录()
    清单路径 = os.path.join(根目录, MANIFEST_NAME)
    if not os.path.isfile(清单路径):
        raise FileNotFoundError(f"未找到知识库清单: {清单路径}")
    try:
        with open(清单路径, "r", encoding="utf-8") as f:
            return json.load(f)
    except json.JSONDecodeError as e:
        raise ValueError(f"知识库清单格式错误: {e}") from e


def _检查在根内(path: str, root: str) -> str:
    """路径 resolve 后校验仍在知识库根目录内（防目录穿越），合法时返回绝对路径"""
    rp = os.path.realpath(path)
    root_r = os.path.realpath(root)
    if not (rp == root_r or rp.startswith(root_r + os.sep)):
        raise ValueError(f"非法的知识库片段路径: {path}")
    return rp


def _触发命中(文本: str, 词表) -> bool:
    low = (文本 or "").lower()
    return any(w.lower() in low for w in 词表)


def _拼接片段(sections: list, 预算: int) -> str:
    """按顺序拼接 (相对路径, 正文) 片段：每份前加分隔头，超预算尾部截断并标注，
    预算耗尽后的片段标注未加载（不静默丢弃）。"""
    parts = []
    used = 0
    for rel, content in sections:
        header = f"\n===== 知识库文档: {rel} =====\n"
        room = 预算 - used - len(header)
        if room <= 0:
            parts.append(f"\n(知识库文档 {rel} 因超出字符预算未加载)\n")
            continue
        if len(content) > room:
            content = content[:room] + "\n（文档已截断）"
        parts.append(header + content)
        used += len(header) + len(content)
    return "".join(parts)


def _装配清单文件(rels: list, root: str, 预算: int):
    """校验并读取清单路径，返回 (拼接文本, 已加载文件相对路径列表)"""
    seen, sections = set(), []
    for rel in rels:
        if rel in seen:
            continue
        seen.add(rel)
        path = _检查在根内(os.path.join(root, rel), root)
        if not os.path.isfile(path):
            raise FileNotFoundError(f"未找到知识库片段: {rel}")
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            sections.append((rel, f.read()))
    return _拼接片段(sections, 预算), [rel for rel, _ in sections]


def _任务相关片段(manifest: dict, 任务类型: str) -> list:
    """返回 [(相对路径, 条件片段条目或 None)]：任务片段在前，条件片段按清单顺序去重"""
    任务片段表 = manifest.get("任务片段", {})
    if 任务类型 not in 任务片段表:
        raise ValueError(f"未知的知识库任务类型: {任务类型}")
    items = []
    seen = set()
    for rel in 任务片段表[任务类型]:
        if rel not in seen:
            seen.add(rel)
            items.append((rel, None))
    for entry in manifest.get("条件片段", []):
        类型限制 = entry.get("任务类型")
        if 类型限制 and 任务类型 not in 类型限制:
            continue
        rel = entry.get("路径")
        if not rel or rel in seen:
            continue
        seen.add(rel)
        items.append((rel, entry))
    return items


def 列出任务文档(任务类型: str, 根目录: str = None) -> list:
    """列出任务类型可用的全部片段路径（任务片段 + 该任务类型的全部条件片段）。

    供 BM25/TF-IDF 建索引使用：清单是文档归属的唯一来源。
    """
    根目录 = 根目录 or 默认知识库根目录()
    manifest = 读取清单(根目录)
    return [rel for rel, _ in _任务相关片段(manifest, 任务类型)]


def 选择片段(任务类型: str, 需求: str = "", 根目录: str = None) -> list:
    """按任务类型与需求触发词返回选中的片段相对路径列表（去重、不读取正文）。

    - 任务片段：按任务类型必选
    - 条件片段：命中触发词才追加；带默认标记的片段命中排除触发词则跳过
    """
    根目录 = 根目录 or 默认知识库根目录()
    manifest = 读取清单(根目录)
    paths = []
    for rel, entry in _任务相关片段(manifest, 任务类型):
        if entry is None:
            paths.append(rel)
            continue
        触发词 = entry.get("触发词") or []
        排除触发词 = entry.get("排除触发词") or []
        if entry.get("默认"):
            if 排除触发词 and _触发命中(需求, 排除触发词):
                continue
        elif not 触发词 or not _触发命中(需求, 触发词):
            continue
        paths.append(rel)
    return paths


def 装配片段(任务类型: str, 需求: str = "", 预算: int = CHAR_BUDGET,
             根目录: str = None, 跳过=()):
    """按任务类型与需求触发词装配片段，返回 (拼接文本, 已加载文件相对路径列表)。

    - 任务片段：按任务类型必选
    - 条件片段：命中触发词才追加；带默认标记的片段命中排除触发词则跳过
    - 重复路径只加载一次；跳过中的相对路径不再装配（用于追加装配时去重）
    - 未知任务类型 / 片段缺失 / 越界路径抛出中文异常
    """
    根目录 = 根目录 or 默认知识库根目录()
    跳过集 = set(跳过 or ())
    paths = [rel for rel in 选择片段(任务类型, 需求, 根目录) if rel not in 跳过集]
    文本, rels = _装配清单文件(paths, 根目录, 预算)
    logger.debug(f"[知识库装配] 任务={任务类型} 片段={len(rels)} 字符={len(文本)}")
    return 文本, rels
