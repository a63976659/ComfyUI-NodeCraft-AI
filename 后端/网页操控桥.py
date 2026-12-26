"""网页操控桥 — 后端与已打开的 ComfyUI 页面（侧边栏前端）之间的命令通道

聊天 SSE 流内嵌 browser_command 事件，前端页面执行后 POST 回
/ai-coder/browser-result。本模块维护命令注册表、串行执行锁，
并提供智能体浏览器工具到页面动作的映射（执行浏览器工具）。
"""
import asyncio
import base64
import json
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Awaitable, Callable

from .文件读写操作 import get_data_dir
from .日志配置 import 获取日志器

logger = 获取日志器("网页操控桥")

# 智能体可见的浏览器工具名集合（工具路由器定义 schema，模型客户端据此免去重）
浏览器工具名 = frozenset({
    "browser_snapshot",
    "browser_click",
    "browser_type",
    "browser_wait",
    "browser_console",
    "browser_eval",
    "browser_screenshot",
    "comfyui_graph",
})

# 工具名 → 页面动作名（前端 网页操控.js 按动作名分发）
_工具动作映射 = {
    "browser_snapshot": "snapshot",
    "browser_click": "click",
    "browser_type": "type",
    "browser_wait": "wait",
    "browser_console": "console",
    "browser_eval": "eval",
    "browser_screenshot": "screenshot",
    "comfyui_graph": "graph",
}

# 单条命令等待页面回传的上限（秒）；browser_wait 前端自身最多等 30s，另留余量
_默认等待秒数 = 15.0
_工具等待秒数 = {
    "browser_snapshot": 10.0,
    "browser_click": 15.0,
    "browser_type": 15.0,
    "browser_wait": 35.0,
    "browser_console": 10.0,
    "browser_eval": 20.0,
    "browser_screenshot": 20.0,
    "comfyui_graph": 20.0,
}
_结果最大字符数 = 12000

# 命令注册表：cmd_id -> Future（等待前端 POST 回传结果）
_待回传: dict[str, asyncio.Future] = {}
# 命令串行锁：API 客户端同轮工具是并行 gather 的，页面命令必须逐条下发执行
_执行锁 = asyncio.Lock()


class SSE页面通道:
    """绑定到一条聊天 SSE 流的页面命令通道。

    写事件回调由聊天路由注入（与 thinking 心跳共用同一把写锁，避免并发写 StreamResponse）。
    """

    def __init__(self, 写事件: Callable[[dict], Awaitable[None]]):
        self._写事件 = 写事件

    async def 执行(self, action: str, args: dict, timeout: float = _默认等待秒数) -> dict:
        cmd_id = uuid.uuid4().hex[:12]
        fut = asyncio.get_running_loop().create_future()
        _待回传[cmd_id] = fut
        try:
            await self._写事件({
                "type": "browser_command",
                "id": cmd_id,
                "action": action,
                "args": args or {},
            })
            try:
                return await asyncio.wait_for(fut, timeout=timeout)
            except asyncio.TimeoutError:
                return {
                    "ok": False,
                    "error": (
                        f"页面在 {timeout:.0f} 秒内未回传结果：页面可能已刷新或关闭，"
                        "或操作卡住（可重新发送消息后再试）"
                    ),
                }
        finally:
            _待回传.pop(cmd_id, None)


async def 提交页面结果(cmd_id: str, ok: bool, data: Any = None, error: str = "") -> bool:
    """前端回传执行结果 → resolve 对应命令的 Future；命令不存在或已超时返回 False。"""
    fut = _待回传.get(cmd_id)
    if fut is None or fut.done():
        return False
    fut.set_result({"ok": bool(ok), "data": data, "error": str(error or "")})
    return True


def _截断文本(text: str, 上限: int = _结果最大字符数) -> str:
    if len(text) <= 上限:
        return text
    return text[:上限] + f"\n...[页面结果已截断，原始共 {len(text)} 字符]"


def _保存截图(data: Any) -> str:
    """把前端返回的 data URL 画布截图落盘到 数据/截图/，返回文件路径文本。"""
    data_url = ""
    if isinstance(data, dict):
        data_url = str(data.get("data_url") or "")
    elif isinstance(data, str):
        data_url = data
    if not data_url.startswith("data:image/") or ";base64," not in data_url:
        return "❌ 截图失败：页面未返回有效的图片数据"
    try:
        头, 编码 = data_url.split(";base64,", 1)
        后缀 = ".png" if "png" in 头 else ".jpg"
        目录 = Path(get_data_dir()) / "截图"
        目录.mkdir(parents=True, exist_ok=True)
        文件 = 目录 / f"comfyui_{datetime.now().strftime('%Y%m%d_%H%M%S')}{后缀}"
        文件.write_bytes(base64.b64decode(编码))
        return (
            f"✅ 节点画布截图已保存: {文件}\n"
            "（仅含节点画布，不含侧边栏/弹窗等 DOM 界面；可让用户打开查看）"
        )
    except Exception as e:
        return f"❌ 截图保存失败: {type(e).__name__}: {e}"


async def 执行浏览器工具(tool_name: str, tool_args: dict, 页面通道) -> str:
    """把浏览器工具调用翻译成页面命令并等待回传，返回给模型的文本结果。"""
    if 页面通道 is None:
        return "❌ 当前会话未连接浏览器页面：网页操控工具仅在侧边栏的流式对话中可用。"
    action = _工具动作映射.get(tool_name)
    if action is None:
        return f"❌ 未知的网页操控工具：{tool_name}"
    tool_args = tool_args or {}
    timeout = _工具等待秒数.get(tool_name, _默认等待秒数)

    async with _执行锁:
        logger.info(f"[网页操控] {tool_name} → action={action} args_keys={list(tool_args.keys())}")
        结果 = await 页面通道.执行(action, tool_args, timeout=timeout)

    if not 结果.get("ok"):
        return f"❌ {tool_name} 失败：{结果.get('error') or '页面未返回错误信息'}"
    if tool_name == "browser_screenshot":
        return _保存截图(结果.get("data"))
    data = 结果.get("data")
    if isinstance(data, str):
        文本 = data
    elif data is None:
        文本 = "✅ 操作已完成"
    else:
        文本 = json.dumps(data, ensure_ascii=False)
    return _截断文本(文本)
