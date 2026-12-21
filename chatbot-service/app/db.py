import uuid

import asyncpg

from app.config import settings

VALID_CATEGORIES = {
    "property", "vehicles", "clothes", "equipment",
    "services", "animals", "boats", "air",
}
VALID_CITIES = {
    "karachi", "lahore", "islamabad", "rawalpindi",
    "faisalabad", "multan", "peshawar", "quetta", "other",
}

_pool: asyncpg.Pool | None = None


async def init_pool() -> None:
    global _pool
    _pool = await asyncpg.create_pool(settings.database_url, min_size=1, max_size=5)
    await _init_chat_schema()


async def close_pool() -> None:
    if _pool is not None:
        await _pool.close()


async def _init_chat_schema() -> None:
    """This service's own schema for conversation persistence — entirely
    separate from the `public` schema Prisma owns/migrates. Only this
    service reads/writes `chatbot.*`.

    Creating a schema needs database-level CREATE privilege, which a
    least-privilege production role (see .env.example) deliberately
    doesn't have — there, an admin pre-creates `chatbot` and grants this
    role CREATE *on that schema* (enough for the tables below). Locally,
    the dev role usually has full rights and this just creates it."""
    async with _pool.acquire() as conn:
        try:
            await conn.execute("CREATE SCHEMA IF NOT EXISTS chatbot")
        except asyncpg.InsufficientPrivilegeError:
            pass

        await conn.execute(
            """
            CREATE TABLE IF NOT EXISTS chatbot.sessions (
                id UUID PRIMARY KEY,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                last_active_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );

            CREATE TABLE IF NOT EXISTS chatbot.messages (
                id BIGSERIAL PRIMARY KEY,
                session_id UUID NOT NULL REFERENCES chatbot.sessions(id) ON DELETE CASCADE,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );

            CREATE INDEX IF NOT EXISTS messages_session_id_idx
                ON chatbot.messages (session_id, created_at);
            """
        )


async def ensure_session(session_id: str | None) -> str:
    """Returns a valid session id, creating a new one if none was given or
    it doesn't exist yet."""
    sid = session_id or str(uuid.uuid4())
    try:
        uuid.UUID(sid)
    except ValueError:
        sid = str(uuid.uuid4())

    async with _pool.acquire() as conn:
        await conn.execute(
            """
            INSERT INTO chatbot.sessions (id) VALUES ($1)
            ON CONFLICT (id) DO UPDATE SET last_active_at = now()
            """,
            uuid.UUID(sid),
        )
    return sid


async def save_message(session_id: str, role: str, content: str) -> None:
    async with _pool.acquire() as conn:
        await conn.execute(
            "INSERT INTO chatbot.messages (session_id, role, content) VALUES ($1, $2, $3)",
            uuid.UUID(session_id),
            role,
            content,
        )


async def get_session_history(session_id: str, limit: int = 20) -> list[dict]:
    try:
        sid = uuid.UUID(session_id)
    except ValueError:
        return []

    async with _pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT role, content FROM chatbot.messages
            WHERE session_id = $1
            ORDER BY created_at ASC
            LIMIT $2
            """,
            sid,
            limit,
        )
    return [dict(row) for row in rows]


def _normalize_enum(value: str | None, valid: set[str]) -> str | None:
    if not value:
        return None
    value = value.strip().lower()
    return value if value in valid else None


async def search_listings(
    category: str | None = None,
    city: str | None = None,
    keyword: str | None = None,
    max_price: float | None = None,
    limit: int = 5,
) -> list[dict]:
    category = _normalize_enum(category, VALID_CATEGORIES)
    city = _normalize_enum(city, VALID_CITIES)
    limit = max(1, min(limit, 10))

    query = """
        SELECT id::text AS id, title, slug, category::text AS category, subcategory,
               pricing_daily, pricing_monthly, pricing_currency,
               location_area, location_city::text AS location_city,
               rating_average, rating_count
        FROM listings
        WHERE status = 'active'
          AND ($1::text IS NULL OR category::text = $1)
          AND ($2::text IS NULL OR location_city::text = $2)
          AND ($3::text IS NULL OR title ILIKE '%' || $3 || '%' OR description ILIKE '%' || $3 || '%')
          AND ($4::numeric IS NULL OR pricing_daily IS NULL OR pricing_daily <= $4)
        ORDER BY featured DESC, rating_average DESC, stats_views DESC
        LIMIT $5
    """
    async with _pool.acquire() as conn:
        rows = await conn.fetch(query, category, city, keyword, max_price, limit)
    return [dict(row) for row in rows]


async def get_listing_details(slug: str) -> dict | None:
    query = """
        SELECT id::text AS id, title, slug, description, category::text AS category, subcategory,
               pricing_hourly, pricing_daily, pricing_weekly, pricing_monthly, pricing_currency,
               location_address, location_area, location_city::text AS location_city,
               features, rating_average, rating_count
        FROM listings
        WHERE slug = $1 AND status = 'active'
        LIMIT 1
    """
    async with _pool.acquire() as conn:
        row = await conn.fetchrow(query, slug)
    return dict(row) if row else None


async def list_categories() -> list[dict]:
    query = """
        SELECT code, name, description, icon
        FROM categories
        WHERE active = true
        ORDER BY "order" ASC
    """
    async with _pool.acquire() as conn:
        rows = await conn.fetch(query)
    return [dict(row) for row in rows]
