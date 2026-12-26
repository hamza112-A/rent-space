# syntax=docker/dockerfile:1.7
ARG PYTHON_VERSION=3.11

# slim (Debian/glibc), not alpine: asyncpg and uvloop ship manylinux
# (glibc) wheels; on musl they'd have to compile from source, needing
# build tools this image is better off without.
FROM python:${PYTHON_VERSION}-slim AS base
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# ---- deps: install into a venv, kept separate from the runtime stage's
# copy of the app so the final image never holds pip/setuptools/wheel. ----
FROM base AS deps
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
COPY requirements.txt ./
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install -r requirements.txt

# ---- dev: uvicorn --reload against a live-mounted source tree. ----
FROM deps AS dev
ENV PATH="/opt/venv/bin:$PATH"
COPY . .
CMD ["uvicorn", "app.main:app", "--reload", "--host", "0.0.0.0", "--port", "8000"]

# ---- runtime: final production image ----
FROM base AS runtime
ENV PATH="/opt/venv/bin:$PATH"

RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*

RUN addgroup --system app && adduser --system --ingroup app app

COPY --from=deps --chown=app:app /opt/venv /opt/venv
COPY --chown=app:app app/ ./app/

ARG APP_VERSION
ARG GIT_SHA
ARG BUILD_DATE
ENV APP_VERSION=${APP_VERSION}

LABEL org.opencontainers.image.title="rent-space-chatbot" \
      org.opencontainers.image.source="https://github.com/hamza112-A/rent-space" \
      org.opencontainers.image.revision=${GIT_SHA} \
      org.opencontainers.image.created=${BUILD_DATE} \
      org.opencontainers.image.version=${APP_VERSION}

USER app
EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD ["python", "-c", "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/chatbot/health').status==200 else 1)"]

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
