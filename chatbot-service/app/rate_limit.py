import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request

from app.config import settings

_hits: dict[str, deque] = defaultdict(deque)


def check_rate_limit(request: Request) -> None:
    client_ip = request.client.host if request.client else "unknown"
    now = time.monotonic()
    window = _hits[client_ip]

    while window and now - window[0] > settings.rate_limit_window_seconds:
        window.popleft()

    if len(window) >= settings.rate_limit_max_requests:
        raise HTTPException(status_code=429, detail="Too many chat requests. Please wait a bit and try again.")

    window.append(now)
