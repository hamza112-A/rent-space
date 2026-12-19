import json
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from app import db
from app.chat import run_chat, stream_chat
from app.config import settings
from app.observability import stats
from app.rate_limit import check_rate_limit
from app.schemas import ChatRequest, ChatResponse, HistoryResponse


@asynccontextmanager
async def lifespan(app: FastAPI):
    await db.init_pool()
    yield
    await db.close_pool()


app = FastAPI(title="Urdu Rent Space Chatbot", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["POST", "GET"],
    allow_headers=["Content-Type"],
)


@app.get("/chatbot/health")
async def health() -> dict:
    return {"status": "ok"}


@app.get("/chatbot/stats")
async def get_stats() -> dict:
    return stats.snapshot()


@app.get("/chatbot/sessions/{session_id}/history", response_model=HistoryResponse)
async def get_history(session_id: str) -> HistoryResponse:
    rows = await db.get_session_history(session_id, limit=40)
    return HistoryResponse(history=[{"role": r["role"], "content": r["content"]} for r in rows])


@app.post("/chatbot/chat", response_model=ChatResponse, dependencies=[Depends(check_rate_limit)])
async def chat(body: ChatRequest) -> ChatResponse:
    reply, listings, session_id = await run_chat(body.message, body.history, body.language, body.session_id)
    return ChatResponse(reply=reply, listings=listings, session_id=session_id)


@app.post("/chatbot/chat/stream", dependencies=[Depends(check_rate_limit)])
async def chat_stream(body: ChatRequest) -> StreamingResponse:
    async def event_source():
        async for event in stream_chat(body.message, body.history, body.language, body.session_id):
            yield f"data: {json.dumps(event)}\n\n"

    return StreamingResponse(event_source(), media_type="text/event-stream")
