"""Tiny API that stores AI-handled calls so the phone app can show them.

Run:  uvicorn main:app --host 0.0.0.0 --port 8000
The agent POSTs finished calls here; the app GETs them. Both send the X-API-Key header.
"""
import json
import os
import sqlite3
from contextlib import closing
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel

API_KEY = os.environ.get("API_KEY", "change-me")
DB_PATH = os.environ.get("DB_PATH", "calls.db")

app = FastAPI(title="Call Agent API")


def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute(
        """CREATE TABLE IF NOT EXISTS ai_calls (
            id TEXT PRIMARY KEY,
            caller_number TEXT,
            caller_name TEXT,
            started_at INTEGER,      -- epoch ms
            duration INTEGER,        -- seconds
            summary TEXT,
            reason TEXT,
            urgency TEXT,
            transcript TEXT          -- JSON list of {role, text, ts}
        )"""
    )
    return conn


def auth(x_api_key: Optional[str] = Header(default=None)) -> None:
    if x_api_key != API_KEY:
        raise HTTPException(status_code=401, detail="bad api key")


class TranscriptLine(BaseModel):
    role: str  # "caller" | "ai"
    text: str
    ts: int


class AiCall(BaseModel):
    id: str
    caller_number: Optional[str] = ""
    caller_name: Optional[str] = None
    started_at: int
    duration: int
    summary: str = ""
    reason: Optional[str] = None
    urgency: Optional[str] = None
    transcript: list[TranscriptLine] = []


def row_to_dict(r: sqlite3.Row) -> dict:
    d = dict(r)
    d["transcript"] = json.loads(d["transcript"] or "[]")
    return d


@app.get("/health")
def health() -> dict:
    return {"ok": True}


@app.post("/calls", dependencies=[Depends(auth)])
def add_call(call: AiCall) -> dict:
    with closing(db()) as conn, conn:
        conn.execute(
            "INSERT OR REPLACE INTO ai_calls VALUES (?,?,?,?,?,?,?,?,?)",
            (
                call.id,
                call.caller_number,
                call.caller_name,
                call.started_at,
                call.duration,
                call.summary,
                call.reason,
                call.urgency,
                json.dumps([t.model_dump() for t in call.transcript]),
            ),
        )
    return {"ok": True}


@app.get("/calls", dependencies=[Depends(auth)])
def list_calls(limit: int = 200) -> list[dict]:
    with closing(db()) as conn:
        rows = conn.execute("SELECT * FROM ai_calls ORDER BY started_at DESC LIMIT ?", (limit,)).fetchall()
    return [row_to_dict(r) for r in rows]
