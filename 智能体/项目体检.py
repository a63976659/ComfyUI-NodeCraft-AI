"""项目体检 — 确定性、只读的插件健康检查。

用于两处：
1. `project_check` 工具 / `/ai-coder/project-check` 接口（Harness 熵管理思路：文档一致性、目录漂移、语法）；
2. 完成前自检（PreCompletionChecklist）：模型写入文件后、宣称完成前必须通过的确定性检查。

所有检查均基于本地文件系统与标准库，不调用 LLM。
"""

import re
from pathlib import Path

from 后端.文件读写操作 import check_python_syntax

_忽略目录 = {
    "__pycache__", ".git", "node_modules", ".venv", "venv", ".eggs", ".tox",
    ".mypy_cache", ".pytest_cache", "dist", "build", "数据",
}
_严重度扣分 = {"high": 15, "medium": 8, "low": 3}


def _遍历文件(root: Path) -> list:
    files = []
    for p in root.rglob("*"):
        if not p.is_file():
            continue
        rel = p.relative_to(root)
        if any(part in _忽略目录 for part in rel.parts):
            continue
        files.append(rel.as_posix())
    return sorted(files)


def _问题(严重度: str, 类别: str, 文件: str, 说明: str) -> dict:
    return {"severity": 严重度, "category": 类别, "file": 文件, "message": 说明}


def _检查语法(root: Path, py_files: list) -> list:
    issues = []
    for rel in py_files[:40]:
        try:
            ok, msg = check_python_syntax(str(root), rel)
        except Exception as e:
            ok, msg = False, f"{type(e).__name__}: {e}"
        if not ok:
            issues.append(_问题("high", "syntax", rel, f"Python 语法错误: {msg}"))
    return issues


def _检查注册与前端(root: Path, all_files: list) -> list:
    issues = []
    init_file = root / "__init__.py"
    js_files = [f for f in all_files if f.endswith(".js")]
    if not init_file.is_file():
        issues.append(_问题("high", "registration", "__init__.py", "缺少 __init__.py（插件入口）"))
        return issues
    init_text = init_file.read_text(encoding="utf-8", errors="replace")
    if "NODE_CLASS_MAPPINGS" not in init_text and "comfy_entrypoint" not in init_text:
        issues.append(_问题("high", "registration", "__init__.py", "未定义 NODE_CLASS_MAPPINGS 节点注册表"))
    if "__all__" not in init_text:
        issues.append(_问题("medium", "registration", "__init__.py", "未定义 __all__（ComfyUI 依赖它加载插件导出）"))
    web_match = re.search(r"WEB_DIRECTORY\s*=\s*[\"']([^\"']+)[\"']", init_text)
    if web_match:
        web_rel = web_match.group(1).strip().lstrip("./").strip("/\\")
        if web_rel and not (root / web_rel).is_dir():
            issues.append(_问题(
                "high", "frontend", "__init__.py",
                f"WEB_DIRECTORY 指向的目录不存在: {web_match.group(1)}",
            ))
    elif js_files:
        issues.append(_问题(
            "medium", "frontend", "__init__.py",
            "存在前端 .js 文件但 __init__.py 未声明 WEB_DIRECTORY",
        ))
    return issues


def _检查目录规范(root: Path, all_files: list) -> list:
    issues = []
    has_zh_node = (root / "节点").is_dir()
    has_zh_web = (root / "网页资源").is_dir()
    has_en_node = (root / "nodes").is_dir()
    has_en_web = (root / "web").is_dir()

    if has_zh_node and has_en_node:
        issues.append(_问题("medium", "layout", "", "同时存在中文 `节点/` 与英文 `nodes/` 两套节点目录，建议迁移统一"))
    if has_zh_web and has_en_web:
        issues.append(_问题("medium", "layout", "", "同时存在中文 `网页资源/` 与英文 `web/` 两套前端目录，建议迁移统一"))

    for rel in all_files:
        if rel == "nodes.py" or (rel.startswith("nodes/") and has_zh_node and not has_en_node):
            issues.append(_问题("medium", "layout", rel, "节点代码应放入 `节点/`（英文项目 `nodes/`），不要放根目录或混用目录"))
            break
    for rel in all_files:
        if rel.endswith(".js") and not rel.startswith(("网页资源/", "web/")) and (has_zh_web or has_en_web):
            target = "网页资源/" if has_zh_web else "web/"
            说明 = f"前端 JS 未放入 {target} 目录"
            issues.append(_问题("medium", "layout", rel, 说明))
            break
    return issues


def _检查文档(root: Path, all_files: list) -> list:
    issues = []
    if "README.md" not in all_files:
        issues.append(_问题("low", "docs", "README.md", "缺少 README.md"))
    else:
        text = (root / "README.md").read_text(encoding="utf-8", errors="replace")
        if not any(k in text for k in ("更新记录", "更新介绍", "Changelog")):
            issues.append(_问题("low", "docs", "README.md", "README.md 缺少「更新记录」模块"))
    return issues


def 执行项目体检(plugin_path) -> dict:
    """执行确定性项目体检，返回 {score, issues, summary}；路径无效时返回空报告。"""
    root = Path(str(plugin_path)) if plugin_path else None
    if root is None or not root.is_dir():
        return {"score": 0, "issues": [], "summary": "插件目录不存在"}
    all_files = _遍历文件(root)
    py_files = [f for f in all_files if f.endswith(".py")]

    issues = []
    issues.extend(_检查语法(root, py_files))
    issues.extend(_检查注册与前端(root, all_files))
    issues.extend(_检查目录规范(root, all_files))
    issues.extend(_检查文档(root, all_files))

    扣分 = sum(_严重度扣分.get(i["severity"], 0) for i in issues)
    score = max(0, 100 - 扣分)
    高 = sum(1 for i in issues if i["severity"] == "high")
    中 = sum(1 for i in issues if i["severity"] == "medium")
    低 = sum(1 for i in issues if i["severity"] == "low")
    summary = (
        f"体检完成：评分 {score}/100，共 {len(issues)} 项问题"
        f"（高 {高} / 中 {中} / 低 {低}），文件 {len(all_files)} 个，Python 文件 {len(py_files)} 个"
    )
    return {"score": score, "issues": issues, "summary": summary}


def 格式化体检报告(report: dict) -> str:
    """把体检结果格式化为可读文本（供工具结果 / 接口返回）。"""
    issues = report.get("issues") or []
    lines = [f"🩺 {report.get('summary', '')}"]
    if not issues:
        lines.append("✅ 未发现问题")
        return "\n".join(lines)
    图标 = {"high": "❌", "medium": "⚠", "low": "ℹ"}
    for item in issues[:20]:
        loc = f" [{item.get('file')}]" if item.get("file") else ""
        lines.append(f"{图标.get(item.get('severity'), '•')} ({item.get('category')}){loc} {item.get('message')}")
    return "\n".join(lines)


def 完成前自检问题(plugin_path) -> str:
    """完成前自检：返回需要修复的问题清单文本；全部通过返回空串。"""
    report = 执行项目体检(plugin_path)
    issues = report.get("issues") or []
    if not issues:
        return ""
    lines = []
    for item in issues[:10]:
        loc = f" [{item.get('file')}]" if item.get("file") else ""
        lines.append(f"- ({item.get('category')}){loc} {item.get('message')}")
    return "\n".join(lines)
