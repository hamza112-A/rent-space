import json
import logging
import time
from collections import Counter
from contextlib import contextmanager
from dataclasses import dataclass, field

logger = logging.getLogger("chatbot")
logger.setLevel(logging.INFO)
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(handler)


@dataclass
class Stats:
    total_requests: int = 0
    blocked: Counter = field(default_factory=Counter)  # reason -> count
    pii_redactions: int = 0
    errors: int = 0
    total_prompt_tokens: int = 0
    total_completion_tokens: int = 0
    latencies_ms: list[float] = field(default_factory=list)

    def record_latency(self, ms: float) -> None:
        self.latencies_ms.append(ms)
        if len(self.latencies_ms) > 500:
            self.latencies_ms.pop(0)

    def avg_latency_ms(self) -> float:
        if not self.latencies_ms:
            return 0.0
        return sum(self.latencies_ms) / len(self.latencies_ms)

    def snapshot(self) -> dict:
        return {
            "total_requests": self.total_requests,
            "blocked": dict(self.blocked),
            "pii_redactions": self.pii_redactions,
            "errors": self.errors,
            "total_prompt_tokens": self.total_prompt_tokens,
            "total_completion_tokens": self.total_completion_tokens,
            "avg_latency_ms": round(self.avg_latency_ms(), 1),
            "sample_size": len(self.latencies_ms),
        }


stats = Stats()


def log_event(event: str, **fields) -> None:
    logger.info(json.dumps({"event": event, **fields}, default=str))


@contextmanager
def timed():
    start = time.monotonic()
    holder: dict = {}
    yield holder
    holder["latency_ms"] = (time.monotonic() - start) * 1000
