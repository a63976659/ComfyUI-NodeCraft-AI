"""状态栏性能指标：最近一分钟请求的延迟与请求成功率。"""
import threading
import time
from collections import deque


class MetricsCollector:
    """线程安全地收集请求耗时与状态码。"""

    def __init__(self):
        self._lock = threading.Lock()
        self._requests = deque(maxlen=10000)  # (timestamp, duration_ms, status)

    def record_request(self, duration_ms: float, status: int):
        with self._lock:
            self._requests.append((time.time(), duration_ms, status))

    def get_metrics(self) -> dict:
        now = time.time()
        window_start = now - 60
        with self._lock:
            recent_requests = [item for item in self._requests if item[0] > window_start]

        durations = sorted(duration for _, duration, _ in recent_requests)
        p90 = durations[int(len(durations) * 0.9)] if durations else None
        successes = sum(1 for _, _, status in recent_requests if status < 400)
        success_rate = successes / len(recent_requests) * 100 if recent_requests else None

        return {
            "latency": {"p90_ms": round(p90, 1) if p90 is not None else None},
            "success_rate_percent": round(success_rate, 1) if success_rate is not None else None,
        }


_metrics = MetricsCollector()


def get_metrics_collector() -> MetricsCollector:
    return _metrics


def extract_cache_hit_rate(report: dict | None) -> float | None:
    """从客户端性能报告提取累计缓存命中率；无缓存输入数据时返回 None。"""
    if not isinstance(report, dict):
        return None
    try:
        if int(report.get("缓存累计输入tokens") or 0) <= 0:
            return None
        return round(float(report.get("缓存累计命中率(%)")), 1)
    except (TypeError, ValueError):
        return None
