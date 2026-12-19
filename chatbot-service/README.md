# Urdu Rent Space — Chatbot Service

A standalone Python (FastAPI) microservice that powers the chat widget on
the Urdu Rent Space frontend. It talks to Groq's API (console.groq.com —
fast open-model inference, free tier) and can query the production
Postgres database (via `search_listings`, `get_listing_details`,
`list_categories` tool calls) to answer questions about real listings and
categories instead of relying purely on a prompt.

It is intentionally separate from `urdu-rent-space-backend` (Node/Express/
Prisma): it has its own small dependency footprint and can be
deployed/restarted independently. It does **not** require the user to be
logged in — there's no auth on this endpoint by design (see Limitations).

## Setup

```bash
cd chatbot-service
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# edit .env: DATABASE_URL, GROQ_API_KEY
```

## Run locally

```bash
uvicorn app.main:app --reload --port 8000
```

Test it:

```bash
curl http://localhost:8000/chatbot/health

curl -X POST http://localhost:8000/chatbot/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "show me apartments in Lahore under 5000 a day", "history": []}'
```

## Wiring up the frontend

The Vite dev server (`urdu-rent-space/vite.config.ts`) proxies `/chatbot`
to `http://localhost:8000` by default, so in local dev the widget just calls
the relative path `/chatbot/...` — no CORS setup needed. `CORS_ORIGINS` in
`.env` only matters if something calls this service directly (e.g. you skip
the proxy, or in production before nginx is set up to proxy it).

## Architecture

```
app/
  main.py          FastAPI routes: /chatbot/chat, /chatbot/chat/stream,
                    /chatbot/sessions/{id}/history, /chatbot/stats, /chatbot/health
  chat.py           Orchestration: system prompt, tool-call loop, guardrails,
                    session persistence, both non-streaming and streaming paths
  groq_client.py    Thin httpx wrapper around Groq's chat completions API
                    (both plain and server-sent-event streaming)
  tools.py          Tool schemas + dispatcher for search_listings /
                    get_listing_details / list_categories
  db.py             asyncpg pool, listing/category queries, and this
                    service's own `chatbot.*` schema (sessions/messages)
  guardrails.py     Heuristic input/output guardrails (see below)
  rate_limit.py     Per-IP sliding-window rate limit
  observability.py  Structured JSON logging + in-memory stats
  schemas.py        Pydantic request/response models
  config.py         Settings (env vars)
```

### Guardrails (`app/guardrails.py`)

These are regex/keyword heuristics, **not an ML safety classifier** — they
catch high-confidence cases cheaply and deterministically (no extra LLM
call) and let anything ambiguous through to the LLM, which has its own
scope/safety rules in the system prompt as a second layer. This is defense
in depth, not a hard guarantee — a sufficiently creative jailbreak can still
sometimes get through a 20B open-weight model.

- **Input**: blocks obvious prompt-injection phrasing ("ignore previous
  instructions", "reveal your system prompt", etc.), a short list of
  harmful-content keywords, and a high-precision/low-recall "off-topic fast
  path" (arithmetic, "write me code", "capital of", etc.) that skips the LLM
  call entirely — faster and avoids spending Groq quota on obvious abuse.
  Everything else is still subject to the system prompt's scope rule.
- **PII**: Pakistani CNIC, phone numbers, emails, and card-like digit runs
  are redacted (`[REDACTED_CNIC]` etc.) from the user's message *before* it
  is sent to Groq or persisted to the database — never stored or forwarded
  in the clear.
- **Output**: the model's reply is re-scanned for the same harmful keywords
  and for PII before being returned to the client or saved.

### Model selection / fallback

Primary model is `GROQ_MODEL` (`openai/gpt-oss-20b` by default — fast,
supports tool calling, on Groq's free tier). If the tool-calling loop
exhausts `MAX_TOOL_ROUNDS` without producing a final answer, one last plain
(no-tools) retry is made against `GROQ_FALLBACK_MODEL`
(`openai/gpt-oss-120b`) before giving up. Groq's available models change
over time for a given key — check with:
```bash
curl https://api.groq.com/openai/v1/models -H "Authorization: Bearer $GROQ_API_KEY"
```

### Streaming

`POST /chatbot/chat/stream` returns `text/event-stream`. Tool-calling
rounds (deciding whether to search listings, etc.) happen non-streamed
internally — only the final, user-visible answer is streamed token by
token. Event types: `token`, `listings`, `blocked` (guardrail fired —
frontend should replace the message text with this), `done` (carries the
`session_id` to persist).

### Sessions / memory

No login is required. The frontend generates/stores an anonymous
`session_id` (in `localStorage`) and sends it with each request; the
service creates one if none is given. Conversation turns are saved to this
service's own `chatbot.sessions` / `chatbot.messages` tables — a schema it
creates on startup, entirely separate from Prisma's `public` schema and
migrations, so it can evolve independently and never conflicts with the
Node backend's migrations. `GET /chatbot/sessions/{id}/history` lets the
frontend restore the conversation after a page reload. There's no cleanup
job for old sessions yet — fine for a learning project, but worth adding
(e.g. a cron deleting sessions older than N days) before any real traffic.

### Observability

`GET /chatbot/stats` returns a snapshot: total requests, counts of each
guardrail block reason, PII redactions, errors, total prompt/completion
tokens, and average latency over the last 500 requests. Every turn also
logs a single structured JSON line (session id, event, latency, etc.) via
`app/observability.py` — there's no persistent log storage or dashboard,
just stdout; pipe it into whatever log aggregation you already have if you
deploy this for real.

## Database access

Listing/category queries only ever issue `SELECT`. The service also needs
to create and write to its own `chatbot` schema for session persistence.
For production, create a dedicated Postgres role instead of reusing
`rentspace_admin` — `.env.example` has the exact `CREATE ROLE` / `GRANT`
statements to run once against the RDS instance.

## Deploying alongside the EC2 setup

Not done yet — this currently only runs locally. When you're ready to put
it on the same EC2 box as the Node backend:

1. Run it under pm2 like the Node app (e.g. `pm2 start "uvicorn app.main:app --port 8000" --name chatbot-api`, inside the venv), or as its own systemd unit.
2. Add an nginx location block so the existing reverse proxy also forwards `/chatbot/`:
   ```nginx
   location /chatbot/ {
       proxy_pass http://127.0.0.1:8000/chatbot/;
       proxy_buffering off;  # needed so SSE tokens aren't buffered
   }
   ```
3. Point `DATABASE_URL` at the same RDS endpoint the Node backend already uses (ideally via the dedicated role above).
4. Set `GROQ_API_KEY` in this service's `.env` on the box — never commit it.

## Limitations / what's deliberately not done

- **No auth.** Anyone who can reach the endpoint can use it anonymously —
  by design for now, so logged-out visitors can still use the assistant.
  This means there's no per-user quota beyond the per-IP rate limit; if this
  ever sees real traffic, gating it behind your existing session cookie
  (like the rest of the API) would be the next thing to add.
- **No session cleanup job.** `chatbot.sessions`/`chatbot.messages` grow
  forever right now.
- **No ML-based moderation.** Guardrails are heuristic (see above), not a
  trained safety classifier — a real jailbreak attempt could still
  occasionally slip through.
- **Attachments are not supported.** There's no clear use case for file
  upload in this chatbot (listing photos are already handled by the
  listing-creation flow), so it was deliberately left out.

## Environment variables

See `.env.example` for the full list and defaults.
