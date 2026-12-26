"""网页操控结果回传路由 — 前端页面执行 browser_command 后 POST 回结果。"""
from aiohttp import web

from .网页操控桥 import 提交页面结果


async def 回传页面结果(request):
    try:
        data = await request.json()
    except Exception:
        return web.json_response({"ok": False, "error": "无效 JSON"}, status=400)
    cmd_id = str(data.get("id") or "")
    if not cmd_id:
        return web.json_response({"ok": False, "error": "缺少 id"}, status=400)
    found = await 提交页面结果(cmd_id, data.get("ok"), data.get("data"), data.get("error", ""))
    return web.json_response({"ok": found})


def register_网页操控路由(routes) -> None:
    """注册页面操控结果回传端点"""
    routes.post("/ai-coder/browser-result")(回传页面结果)
