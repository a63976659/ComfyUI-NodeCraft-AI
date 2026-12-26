"""跨会话记忆 — 全局要求文件

参考 StepCode 的「文件即记忆」设计：全局要求是一份纯 Markdown 文件
（数据/记忆/全局要求.md），一行一条，用户可直接编辑；每轮对话把文件内容
注入动态上下文块（超长截断）。项目级规则由插件目录的 AGENTS.md / AI说明.md
承载（见 后端/聊天上下文.py），不再存入记忆 JSON。
"""

import os
import re
import sys
import tempfile
import threading
from pathlib import Path

_plugin_root = str(Path(__file__).parent.parent.resolve())
if _plugin_root not in sys.path:
    sys.path.insert(0, _plugin_root)
from 后端.日志配置 import 获取日志器

logger = 获取日志器("跨会话记忆")

# 注入文本的最大字符数（超出截断，避免撑爆上下文）
MAX_RULES_CHARS = 2400
# 文件内容的最大字符数（保存时校验）
MAX_FILE_CHARS = 20000
# 单条追加内容的最大字符数
MAX_ENTRY_CHARS = 1000

# 显式保存时拒绝保存的敏感内容（仅拦截明显密钥/令牌/手机号）
_SECRET_PATTERN = re.compile(
    r"(?i)(?:api[\s_-]?key|token|secret|password|passwd|密码|密钥|令牌)\s*[:=：是]?\s*[A-Za-z0-9_\-]{8,}"
)
_PHONE_PATTERN = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")


def 包含敏感信息(text: str) -> bool:
    text = text or ""
    return bool(_SECRET_PATTERN.search(text) or _PHONE_PATTERN.search(text))


class 全局要求管理器:
    """全局要求文件（数据/记忆/全局要求.md）读写与注入文本生成。

    线程安全：内部使用 RLock 保护读写，适用于 asyncio.to_thread 调用。
    """

    def __init__(self, 记忆目录: Path):
        self.记忆目录 = Path(记忆目录)
        self.要求文件 = self.记忆目录 / "全局要求.md"
        self._lock = threading.RLock()

    def _路径安全(self) -> bool:
        try:
            return self.要求文件.resolve().is_relative_to(self.记忆目录.resolve())
        except OSError:
            return False

    def 读取(self) -> str:
        """读取全局要求全文（文件不存在或读取失败时返回空串）。"""
        with self._lock:
            if not self._路径安全():
                logger.warning("全局要求文件路径不合法，已拒绝读取")
                return ""
            try:
                return self.要求文件.read_text(encoding="utf-8").rstrip("\n")
            except FileNotFoundError:
                return ""
            except OSError as e:
                logger.warning(f"读取全局要求失败: {e}")
                return ""

    def 保存(self, content: str) -> str:
        """保存全局要求内容（空内容等价清空，删除文件），返回实际保存的文本。"""
        if not isinstance(content, str):
            raise ValueError("内容必须为字符串")
        content = content.replace("\r\n", "\n").strip()
        if len(content) > MAX_FILE_CHARS:
            raise ValueError(f"内容过长（上限 {MAX_FILE_CHARS} 字符）")
        if 包含敏感信息(content):
            raise ValueError("内容疑似包含敏感信息（密钥/令牌/手机号），已拒绝保存")

        with self._lock:
            if not self._路径安全():
                raise ValueError("全局要求文件路径不合法，已拒绝保存")
            if not content:
                try:
                    self.要求文件.unlink()
                except FileNotFoundError:
                    pass
                return ""

            self.记忆目录.mkdir(parents=True, exist_ok=True)
            tmp_fd = None
            tmp_path = None
            try:
                tmp_fd, tmp_path = tempfile.mkstemp(
                    dir=str(self.记忆目录), suffix=".tmp", prefix="rules_"
                )
                with os.fdopen(tmp_fd, "w", encoding="utf-8") as f:
                    tmp_fd = None
                    f.write(content + "\n")
                    f.flush()
                    os.fsync(f.fileno())
                os.replace(tmp_path, str(self.要求文件))
                tmp_path = None
            except Exception as e:
                logger.error(f"保存全局要求失败: {e}")
                raise
            finally:
                if tmp_fd is not None:
                    try:
                        os.close(tmp_fd)
                    except OSError:
                        pass
                if tmp_path is not None:
                    try:
                        os.unlink(tmp_path)
                    except OSError:
                        pass
        return content

    def 追加(self, content: str) -> str:
        """追加一条要求（每行一条，已存在则跳过），返回保存后的全文。"""
        if not isinstance(content, str) or not content.strip():
            raise ValueError("内容不能为空")
        line = " ".join(part.strip() for part in content.splitlines() if part.strip())
        if len(line) > MAX_ENTRY_CHARS:
            raise ValueError(f"单条要求过长（上限 {MAX_ENTRY_CHARS} 字符）")
        if 包含敏感信息(line):
            raise ValueError("内容疑似包含敏感信息（密钥/令牌/手机号），已拒绝保存")

        with self._lock:
            existing = self.读取()
            lines = [ln.strip() for ln in existing.splitlines()]
            if line.startswith(("- ", "* ")):
                line = line[2:].strip()
            entry = f"- {line}"
            if entry in lines or line in lines:
                return existing.strip()
            new_content = f"{existing.rstrip()}\n{entry}" if existing.strip() else entry
            return self.保存(new_content)

    def 获取记忆注入(self) -> dict:
        """生成可注入文本及来源元数据（供动态上下文块与 memory_sources 使用）。"""
        text = self.读取().strip()
        if not text:
            return {"text": "", "used": []}

        truncated = len(text) > MAX_RULES_CHARS
        if truncated:
            text = text[:MAX_RULES_CHARS].rstrip()
        body = f"\n## 用户全局要求（跨所有插件生效，必须遵守）\n{text}"
        if truncated:
            body += "\n...(全局要求过长已截断，完整内容见 数据/记忆/全局要求.md)"
        first_line = text.splitlines()[0] if text else ""
        return {
            "text": body,
            "used": [{
                "id": None,
                "kind": "global",
                "title": "全局要求",
                "summary": first_line[:120],
            }],
        }
