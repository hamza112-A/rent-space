from typing import Literal

from pydantic import BaseModel, Field


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    history: list[ChatMessage] = Field(default_factory=list, max_length=20)
    session_id: str | None = None
    # User's app-wide language preference (from LanguageContext), used to
    # steer the reply language. Not authenticated/trusted for anything else.
    language: Literal["en", "ur"] | None = None


class ListingCard(BaseModel):
    id: str
    title: str
    slug: str
    category: str | None = None
    location_city: str | None = None
    pricing_daily: float | None = None
    pricing_monthly: float | None = None
    pricing_currency: str | None = None
    rating_average: float | None = None


class ChatResponse(BaseModel):
    reply: str
    listings: list[ListingCard] = Field(default_factory=list)
    session_id: str


class HistoryResponse(BaseModel):
    history: list[ChatMessage]
