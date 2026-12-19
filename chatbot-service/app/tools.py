from decimal import Decimal
from typing import Any

from app import db

TOOL_SCHEMAS = [
    {
        "type": "function",
        "function": {
            "name": "search_listings",
            "description": (
                "Search active rental listings on Urdu Rent Space. Use this whenever "
                "the user asks to find, browse, or compare things to rent."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "category": {
                        "type": "string",
                        "enum": list(db.VALID_CATEGORIES),
                        "description": "Listing category, if the user mentioned one.",
                    },
                    "city": {
                        "type": "string",
                        "enum": list(db.VALID_CITIES),
                        "description": "City the user wants to rent in, if mentioned.",
                    },
                    "keyword": {
                        "type": "string",
                        "description": "Free-text keyword to match against title/description.",
                    },
                    "max_price": {
                        "type": "number",
                        "description": "Maximum daily price in the listing's currency, if the user gave a budget.",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "Max number of results to return (default 5, max 10).",
                    },
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_listing_details",
            "description": "Get full details for one specific listing by its slug.",
            "parameters": {
                "type": "object",
                "properties": {
                    "slug": {"type": "string", "description": "The listing's slug."},
                },
                "required": ["slug"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_categories",
            "description": "List all active rental categories available on the platform.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
]


def _jsonify(value: Any) -> Any:
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, list):
        return [_jsonify(v) for v in value]
    if isinstance(value, dict):
        return {k: _jsonify(v) for k, v in value.items()}
    return value


async def dispatch_tool(name: str, args: dict) -> dict:
    if name == "search_listings":
        results = await db.search_listings(
            category=args.get("category"),
            city=args.get("city"),
            keyword=args.get("keyword"),
            max_price=args.get("max_price"),
            limit=args.get("limit", 5),
        )
        return {"listings": _jsonify(results)}

    if name == "get_listing_details":
        slug = args.get("slug")
        result = await db.get_listing_details(slug) if slug else None
        if result is None:
            return {"error": "Listing not found or no longer active."}
        return {"listing": _jsonify(result)}

    if name == "list_categories":
        results = await db.list_categories()
        return {"categories": _jsonify(results)}

    return {"error": f"Unknown tool: {name}"}
