"""
数据迁移框架 — 版本化数据模型变更管理

使用方式：
    from 后端.数据迁移 import 执行迁移
    await 执行迁移()  # 启动时调用，自动执行未应用的迁移

注册新迁移：
    @注册迁移(版本号=2, 描述="为会话表补充新字段")
    async def _迁移_002():
        ...
"""
import json
import shutil
from datetime import datetime
from pathlib import Path

from .日志配置 import 获取日志器
from .系统环境映射 import get_custom_nodes_path

logger = 获取日志器(__name__)

_数据根 = Path(__file__).resolve().parent.parent / "数据"
_版本文件 = _数据根 / "migration_version.json"


def _读取当前版本() -> int:
    """读取已应用的最高迁移版本号"""
    if _版本文件.exists():
        try:
            data = json.loads(_版本文件.read_text("utf-8"))
            return int(data.get("version", 0))
        except (json.JSONDecodeError, KeyError, ValueError, OSError):
            pass
    return 0


def _写入版本(版本号: int) -> None:
    """持久化当前迁移版本"""
    _版本文件.parent.mkdir(parents=True, exist_ok=True)
    _版本文件.write_text(
        json.dumps(
            {"version": 版本号, "updated_at": datetime.now().isoformat()},
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )


# ─── 迁移注册表 ────────────────────────────────────────────
_迁移列表: list[dict] = []


def 注册迁移(版本号: int, 描述: str):
    """装饰器：注册一个迁移函数。

    Args:
        版本号: 单调递增的整数；同一版本号只允许注册一次。
        描述: 简短的中文描述，用于日志输出。
    """
    def decorator(fn):
        # 防止同一版本号被重复注册
        for m in _迁移列表:
            if m["version"] == 版本号:
                raise ValueError(f"迁移版本号 {版本号} 已被注册：{m['description']}")
        _迁移列表.append({
            "version": int(版本号),
            "description": 描述,
            "up": fn,
        })
        return fn
    return decorator


async def 执行迁移() -> None:
    """执行所有未应用的迁移（按版本号升序）。

    - 每个迁移成功后立即写入版本文件，避免中途失败重跑已成功的步骤；
    - 同步函数与 async 函数都支持；
    - 任一迁移失败将抛出 RuntimeError，由调用方决定是否中断启动。
    """
    当前版本 = _读取当前版本()
    待执行 = sorted(
        [m for m in _迁移列表 if m["version"] > 当前版本],
        key=lambda m: m["version"],
    )

    if not 待执行:
        logger.debug(f"数据迁移：当前版本 {当前版本}，无待执行迁移")
        return

    logger.info(f"数据迁移：当前版本 {当前版本}，待执行 {len(待执行)} 个迁移")

    for 迁移 in 待执行:
        try:
            logger.info(f"  执行迁移 v{迁移['version']}: {迁移['description']}")
            result = 迁移["up"]()
            # 支持异步迁移函数
            if hasattr(result, "__await__"):
                await result
            _写入版本(迁移["version"])
            logger.info(f"  ✓ 迁移 v{迁移['version']} 完成")
        except Exception as e:
            logger.error(f"  ✗ 迁移 v{迁移['version']} 失败: {e}", exc_info=True)
            raise RuntimeError(f"数据迁移失败于 v{迁移['version']}: {e}") from e


# ─── 阶段三：会话存储迁移至 SQLite ───────────────────────────
@注册迁移(版本号=2, 描述="会话JSON文件迁移至SQLite（数据/会话.db）")
def _迁移_002():
    """将 数据/会话/*.json 逐个导入 SQLite，成功后将 JSON 移入备份目录。

    行为约束：
    - 幂等：版本机制保证正常只跑一次；即使重复执行，已在库中的会话
      会被跳过（不覆盖），已备份的 JSON 不会重复处理；
    - 空数据兼容：全新安装无任何会话 JSON 时直接返回（仅建空库）；
    - 单文件失败：记日志并跳过（原 JSON 原地保留），不中断整体迁移；
    - 备份：导入成功的 JSON 移动到 数据/会话_backup_json/（不删除），
      旧的 会话索引.json 也一并移入备份目录（SQLite 方案下已废弃）。

    回滚预案（回到 JSON 文件方案）：
    1. 删除 数据/会话.db（连同 .db-wal / .db-shm）；
    2. 将 数据/会话_backup_json/ 下的 *.json 移回 数据/会话/；
    3. 将 数据/migration_version.json 的 version 回退为 1；
    4. 代码回退到 JSON 存储版本（会话索引.json 会自愈重建）。
    """
    from .会话存储SQLite import get_db_path, 保存会话, 会话是否存在

    会话目录 = _数据根 / "会话"
    json文件列表 = sorted(会话目录.glob("*.json")) if 会话目录.exists() else []

    db已存在 = get_db_path().exists()
    if not json文件列表:
        # 空数据（全新安装）：无需导入，后续读写时自动建库
        logger.info("  无存量会话 JSON 文件，跳过导入")
        return
    if db已存在:
        # 库已存在（异常情况：如手动回退过版本号）：仍逐个导入，
        # 但 会话是否存在 守卫会跳过库中已有的会话，不覆盖更新数据
        logger.warning("  会话.db 已存在，仅导入库中缺失的会话（不覆盖）")

    备份目录 = _数据根 / "会话_backup_json"
    备份目录.mkdir(parents=True, exist_ok=True)

    成功数 = 0
    跳过数 = 0
    for json文件 in json文件列表:
        try:
            data = json.loads(json文件.read_text(encoding="utf-8"))
            if not isinstance(data, dict) or not data.get("id"):
                raise ValueError("结构异常或缺少 id 字段")
            if 会话是否存在(data["id"]):
                logger.info("  会话已在库中，跳过导入: %s", json文件.name)
            else:
                保存会话(data)
            # 导入成功：移入备份目录（不删除，作为回滚手段）
            目标 = 备份目录 / json文件.name
            if 目标.exists():
                目标.unlink()  # 重复执行时旧备份让位，保留最新一份
            shutil.move(str(json文件), str(目标))
            成功数 += 1
        except Exception as e:
            # 单文件失败：跳过并记日志（原文件原地保留），不中断整体
            跳过数 += 1
            logger.warning("  会话文件导入失败，已跳过: %s (%s)", json文件.name, e)

    # 旧索引文件随 JSON 方案一并废弃，移入备份目录
    索引文件 = _数据根 / "会话索引.json"
    if 索引文件.exists():
        try:
            目标 = 备份目录 / 索引文件.name
            if 目标.exists():
                目标.unlink()
            shutil.move(str(索引文件), str(目标))
        except OSError as e:
            logger.warning("  会话索引.json 归档失败（不影响迁移）: %s", e)

    logger.info(
        "  会话迁移完成：成功 %d 个，跳过 %d 个，备份目录: %s",
        成功数, 跳过数, 备份目录,
    )


# ─── 阶段四：API 配置迁移至多配置方案列表 ──────────────
@注册迁移(版本号=3, 描述="API配置迁移至多配置方案列表（api_profiles）")
def _迁移_003():
    """将设置中已有的顶层 API 配置（base_url/api_key/model_name）转为
    api_profiles 列表中的第一套配置方案，并标记为当前激活配置。

    行为约束：
    - 幂等：api_profiles 已有内容时直接跳过；
    - 空配置兼容：未填过 api_key 且未填模型名时无需创建，直接返回；
    - 加解密由 load_settings/save_settings 统一处理，迁移不碰密文。
    """
    import uuid

    from .文件读写操作 import load_settings, save_settings

    settings = load_settings()
    if settings.get("api_profiles"):
        logger.info("  api_profiles 已存在，跳过")
        return
    if not (settings.get("api_key") or settings.get("model_name")):
        logger.info("  无已配置的 API 信息，跳过")
        return

    配置ID = uuid.uuid4().hex[:8]
    配置 = {
        "id": 配置ID,
        "name": settings.get("model_name") or "默认配置",
        "api_provider": settings.get("api_provider", "custom"),
        "base_url": settings.get("base_url", ""),
        "api_key": settings.get("api_key", ""),
        "model_name": settings.get("model_name", ""),
    }
    save_settings({"api_profiles": [配置], "active_api_profile_id": 配置ID})
    logger.info("  已将现有 API 配置转为配置方案: %s", 配置["name"])


@注册迁移(版本号=5, 描述="跨会话记忆 JSON 迁移为全局要求文件与插件 AGENTS.md")
def _迁移_005():
    """把旧 数据/记忆/跨会话记忆.json 迁成文件（参考 StepCode 的「文件即记忆」）：
    - 全局记忆.用户偏好（enabled 且 active）→ 数据/记忆/全局要求.md（每行一条）
    - 插件记忆[*].项目规则 / 上下文 → custom_nodes/<插件>/AGENTS.md 追加章节
    - 备份为 跨会话记忆.pre_v5.json 后删除旧 JSON
    """
    mem_dir = (_数据根 / "记忆").resolve()
    memory_file = mem_dir / "跨会话记忆.json"
    if not memory_file.resolve().is_relative_to(mem_dir):
        raise RuntimeError("旧记忆文件路径不合法")
    if memory_file.exists():
        try:
            data = json.loads(memory_file.read_text("utf-8"))
        except (json.JSONDecodeError, OSError) as e:
            raise RuntimeError(f"读取旧记忆文件失败: {e}") from e
        if not isinstance(data, dict):
            raise RuntimeError("旧记忆文件根节点不是对象")
        backup = memory_file.with_name("跨会话记忆.pre_v5.json")
        if not backup.resolve().is_relative_to(mem_dir):
            raise RuntimeError("旧记忆备份路径不合法")
        try:
            if not backup.exists():
                shutil.copy2(memory_file, backup)
        except OSError as e:
            raise RuntimeError(f"备份旧记忆文件失败: {e}") from e

        _迁移全局要求(data, mem_dir)
        _迁移插件记忆(data)
        try:
            memory_file.unlink()
        except OSError as e:
            logger.warning("  旧记忆文件删除失败（保留）: %s", e)

def _记忆条目文本(value) -> str:
    text = str(value or "").strip()
    if text.startswith(("- ", "* ")):
        text = text[2:].strip()
    return text


def _迁移全局要求(data: dict, mem_dir: Path):
    """旧 用户偏好（active+enabled）→ 数据/记忆/全局要求.md（去重追加）。"""
    mem_dir = mem_dir.resolve()
    rules_file = mem_dir / "全局要求.md"
    if not rules_file.resolve().is_relative_to(mem_dir):
        raise RuntimeError("全局要求文件路径不合法")
    existing = ""
    if rules_file.exists():
        try:
            existing = rules_file.read_text("utf-8")
        except OSError as e:
            raise RuntimeError(f"读取全局要求文件失败: {e}") from e
    lines = [ln.strip() for ln in existing.splitlines() if ln.strip()]
    seen = set(lines)

    def _追加(line: str):
        line = _记忆条目文本(line)
        if not line:
            return
        entry = f"- {line}"
        if entry in seen or line in seen:
            return
        lines.append(entry)
        seen.add(entry)

    global_mem = data.get("全局记忆") or {}
    if not isinstance(global_mem, dict):
        raise RuntimeError("旧记忆文件 全局记忆 节点不是对象")
    preferences = global_mem.get("用户偏好") or []
    if not isinstance(preferences, list):
        raise RuntimeError("旧记忆文件 用户偏好 节点不是列表")
    for item in preferences:
        if not isinstance(item, dict):
            continue
        if not item.get("enabled", True) or item.get("status", "active") != "active":
            continue
        value = str(item.get("value") or "").strip()
        if not value:
            continue
        key = str(item.get("key") or "").strip()
        if item.get("source") == "auto" or key.startswith("自动提取-") or not key:
            _追加(value)
        else:
            _追加(f"{key}: {value}")

    if lines:
        try:
            mem_dir.mkdir(parents=True, exist_ok=True)
            rules_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
        except OSError as e:
            raise RuntimeError(f"写入全局要求文件失败: {e}") from e


def _迁移插件记忆(data: dict):
    """旧 插件记忆.项目规则 / 上下文 → 插件目录 AGENTS.md（或已有 AI说明.md）。"""
    plugins = data.get("插件记忆") or {}
    if not isinstance(plugins, dict):
        return
    custom_nodes = get_custom_nodes_path().resolve()
    for plugin_name, plugin_data in plugins.items():
        if not isinstance(plugin_name, str) or not plugin_name.strip() or not isinstance(plugin_data, dict):
            continue
        plugin_name = plugin_name.strip()
        if Path(plugin_name).name != plugin_name or plugin_name in (".", ".."):
            continue
        raw_rules = plugin_data.get("项目规则") or []
        raw_contexts = plugin_data.get("上下文") or []
        if not isinstance(raw_rules, list) or not isinstance(raw_contexts, list):
            raise RuntimeError(f"插件 {plugin_name} 记忆节点格式不正确")
        rules = [_记忆条目文本(r.get("content")) for r in raw_rules if isinstance(r, dict)]
        contexts = [_记忆条目文本(c.get("content")) for c in raw_contexts if isinstance(c, dict)]
        rules = [r for r in rules if r]
        contexts = [c for c in contexts if c]
        if not rules and not contexts:
            continue
        plugin_dir = (custom_nodes / plugin_name).resolve()
        if not plugin_dir.is_relative_to(custom_nodes):
            raise RuntimeError(f"插件目录路径不合法: {plugin_name}")
        if not plugin_dir.is_dir():
            logger.info("  插件目录不存在，跳过插件记忆迁移: %s", plugin_name)
            continue
        target = None
        for fname in ("AI说明.md", "AGENTS.md"):
            cand = plugin_dir / fname
            if cand.is_file():
                target = cand
                break
        if target is None:
            target = plugin_dir / "AGENTS.md"
        if not target.resolve().is_relative_to(plugin_dir):
            raise RuntimeError(f"插件规则文件路径不合法: {target}")
        try:
            text = target.read_text("utf-8") if target.exists() else ""
        except OSError as e:
            raise RuntimeError(f"读取插件规则文件失败 {target}: {e}") from e
        existing_lines = {ln.strip() for ln in text.splitlines()}
        new_rules = [r for r in rules if r not in existing_lines and f"- {r}" not in existing_lines]
        new_contexts = [c for c in contexts if c not in existing_lines and f"- {c}" not in existing_lines]
        if not new_rules and not new_contexts:
            continue
        parts = [text.rstrip()] if text.strip() else []
        if new_rules:
            parts.append("## 项目规则（由记忆迁移）\n" + "\n".join(f"- {r}" for r in new_rules))
        if new_contexts:
            parts.append("## 项目笔记（由记忆迁移）\n" + "\n".join(f"- {c}" for c in new_contexts))
        try:
            target.write_text("\n\n".join(parts) + "\n", encoding="utf-8")
        except OSError as e:
            raise RuntimeError(f"写入插件规则文件失败 {target}: {e}") from e
