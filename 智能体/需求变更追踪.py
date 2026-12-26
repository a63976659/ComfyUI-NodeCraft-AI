"""需求变更追踪 — 长对话 / 上下文压缩 / 会话续接时保留用户最新要求。

纯 Python 标准库实现（词项重叠 + 变更信号词表），不调用 LLM、不依赖向量库：
1. 只检索用户发言（跳过系统注入块与摘要），避免模型回复、旧草稿和工具输出干扰；
2. 除当前任务关键词外，额外召回含「改为 / 撤回 / 作废 / 最终确认」等变更信号的原话，
   找回那些与任务关键词重合度低、却会改变最终结果的用户发言；
3. 输出按轮次排序的「最新需求决定」块，交给模型判断最终生效要求（以最新为准）。
"""

import re

# 系统注入的消息块：不是用户真实发言，不参与需求检索
_注入前缀 = (
    "[本轮参考上下文]",
    "[操作台账]",
    "[历史对话摘要]",
    "[最新需求决定]",
    "## 最新需求决定",
    "## 会话交接",
    "[会话交接]",
    "[系统提醒",
    "[系统提示",
    "[注意:",
)

# 需求变更信号词（中文 + 英文），按实际用户表达习惯维护
_变更信号词 = (
    "改为", "改成", "改回", "换成", "替换", "变更为", "调整为", "调整成",
    "撤回", "撤销", "作废", "取消", "去掉", "删掉", "删除", "移除", "不用", "不要", "别用", "别再",
    "新增", "增加", "补充", "加上", "添加", "只保留", "只改", "重做", "重新", "按新",
    "最终", "确定", "确认", "保持不变", "维持", "沿用", "统一",
)
_变更信号词英文 = (
    "instead", "change to", "replace", "revert", "remove", "cancel", "drop",
    "keep", "final", "confirm", "update to", "switch to",
)

# 任务进度状态图标（与工具路由器 update_plan 输出保持一致）
状态图标 = {"completed": "☑", "in_progress": "▶", "pending": "☐"}

_每条需求最大字符数 = 160


def _文本片段(text: str) -> set:
    """生成用于相关性打分的英文词 + 中文二元组集合（与跨会话记忆同口径）。"""
    text = (text or "").lower()
    words = set(re.findall(r"[a-z0-9_]{2,}", text))
    for seg in re.findall(r"[\u4e00-\u9fff]+", text):
        if len(seg) == 1:
            words.add(seg)
        else:
            words.update(seg[i:i + 2] for i in range(len(seg) - 1))
    return words


def _含变更信号(text: str) -> bool:
    low = (text or "").lower()
    if any(w in low for w in _变更信号词英文):
        return True
    return any(w in (text or "") for w in _变更信号词)


def _真实用户消息(messages: list) -> list:
    """提取真实用户发言，返回 [{"轮次": int, "text": str}]（轮次从 1 开始）。"""
    result = []
    round_no = 0
    for msg in messages or []:
        if not isinstance(msg, dict) or msg.get("role") != "user":
            continue
        content = msg.get("content", "")
        if not isinstance(content, str):
            continue
        text = content.strip()
        if not text or text.startswith(_注入前缀):
            continue
        round_no += 1
        result.append({"轮次": round_no, "text": text})
    return result


def _截断片段(text: str, limit: int = _每条需求最大字符数) -> str:
    snippet = re.sub(r"\s+", " ", text).strip()
    if len(snippet) > limit:
        snippet = snippet[:limit] + "…"
    return snippet


def 提取最新需求决定(messages: list, 最多条数: int = 6, 最少轮次: int = 2) -> str:
    """从历史消息中提取用户最新要求，返回可注入的文本块；无内容时返回空串。

    - 只检索用户发言（跳过系统注入块）
    - 评分 = 与当前任务的关键词重叠 + 变更信号加权 + 轻微轮次加权
    - 选出的条目按轮次排序，冲突时以最新为准
    """
    msgs = _真实用户消息(messages)
    if len(msgs) < 最少轮次:
        return ""

    query = msgs[-1]["text"]
    q_tokens = _文本片段(query)
    scored = []
    for item in msgs:
        text = item["text"]
        overlap = len(q_tokens & _文本片段(text))
        change = _含变更信号(text)
        if not change and overlap == 0 and item is not msgs[-1]:
            continue
        score = overlap + (3 if change else 0) + item["轮次"] * 0.01
        scored.append((score, item))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    chosen = scored[:最多条数]
    chosen.sort(key=lambda pair: pair[1]["轮次"])

    seen = set()
    lines = []
    for _, item in chosen:
        snippet = _截断片段(item["text"])
        if not snippet or snippet in seen:
            continue
        seen.add(snippet)
        lines.append(f"- 第{item['轮次']}轮: {snippet}")
    if not lines:
        return ""
    return (
        "## 最新需求决定（用户多轮沟通中修改/确认的要求，按时间顺序；冲突时以最新为准）\n"
        + "\n".join(lines)
    )


def 格式化任务进度(进度: dict) -> str:
    """把持久化的任务进度 dict 格式化为可注入文本；无内容返回空串。"""
    if not isinstance(进度, dict):
        return ""
    steps = 进度.get("steps") or []
    acceptance = 进度.get("acceptance") or []
    lines = []
    if steps:
        完成数 = sum(1 for s in steps if isinstance(s, dict) and s.get("status") == "completed")
        lines.append(f"进度: {完成数}/{len(steps)} 步已完成")
        for i, item in enumerate(steps):
            if not isinstance(item, dict):
                continue
            status = str(item.get("status", "pending"))
            icon = 状态图标.get(status, "☐")
            desc = str(item.get("step", "")).strip()[:100]
            if desc:
                lines.append(f"{icon} {i + 1}. {desc}")
    if acceptance:
        lines.append("验收标准（完成标准）:")
        for item in acceptance:
            text = str(item).strip()
            if text:
                lines.append(f"- {text}")
    if not lines:
        return ""
    header = "## 当前任务进度（跨会话保存）"
    if 进度.get("更新时间"):
        header += f"（更新于 {进度['更新时间']}）"
    return header + "\n" + "\n".join(lines)


def 构建交接块(messages: list, 进度: dict = None, 实际状态: str = "") -> str:
    """构建会话交接块：当前任务 + 未完成步骤 + 验收标准 + 最新要求 + 实际执行状态。"""
    msgs = _真实用户消息(messages)
    parts = []
    if msgs:
        parts.append("当前任务（用户最近一次请求）: " + _截断片段(msgs[-1]["text"], 200))

    if isinstance(进度, dict):
        steps = [s for s in (进度.get("steps") or []) if isinstance(s, dict)]
        unfinished = [s for s in steps if s.get("status") != "completed"]
        if unfinished:
            lines = ["未完成步骤:"]
            for i, item in enumerate(steps):
                if item.get("status") == "completed":
                    continue
                status = str(item.get("status", "pending"))
                icon = 状态图标.get(status, "☐")
                lines.append(f"{icon} {i + 1}. {str(item.get('step', '')).strip()[:100]}")
            parts.append("\n".join(lines))
        acceptance = 进度.get("acceptance") or []
        if acceptance:
            parts.append("验收标准:\n" + "\n".join(f"- {str(a).strip()}" for a in acceptance if str(a).strip()))

    if len(msgs) >= 2:
        需求块 = 提取最新需求决定(messages, 最多条数=4, 最少轮次=2)
        if 需求块:
            parts.append(需求块)

    if 实际状态:
        parts.append("实际执行状态（来自文件系统核实）:\n" + 实际状态.strip())

    if not parts:
        return ""
    return "## 会话交接（恢复上次任务时核实，不要重复已完成操作）\n" + "\n\n".join(parts)
