"""LiveKit voice agent that answers forwarded calls with Gemini Live.

Flow: caller -> your carrier forwards the unanswered call -> Twilio number -> LiveKit SIP
-> this agent talks to the caller -> on hang-up, a summary + transcript is POSTed to server/.
"""
import json
import logging
import os
import time
import uuid

import aiohttp
from dotenv import load_dotenv
from google import genai
from google.genai import types as genai_types
from livekit import api
from livekit.agents import Agent, AgentServer, AgentSession, JobContext, RunContext, function_tool
from livekit.plugins import google

load_dotenv()
log = logging.getLogger("call-agent")

OWNER_NAME = os.environ.get("OWNER_NAME", "the phone owner")
API_URL = os.environ.get("API_URL", "http://localhost:8000").rstrip("/")
API_KEY = os.environ.get("API_KEY", "change-me")
GEMINI_MODEL = os.environ.get("GEMINI_LIVE_MODEL", "gemini-3.1-flash-live-preview")
SUMMARY_MODEL = os.environ.get("GEMINI_SUMMARY_MODEL", "gemini-3.1-flash-lite")
VOICE = os.environ.get("GEMINI_VOICE", "Puck")

OWNER_GENDER = os.environ.get("OWNER_GENDER", "").strip().lower()  # "male" | "female" | "" (unspecified)

if OWNER_GENDER in ("male", "female"):
    GENDER_RULE = f"Speak about yourself as a {OWNER_GENDER} (use matching Hindi verb forms, e.g. bol raha/rahi hoon)."
else:
    GENDER_RULE = "Avoid gendered self-references in Hindi (prefer phrasing that works for any gender)."

INSTRUCTIONS = f"""You are {OWNER_NAME}, answering your own phone because you could not pick up the first time.
Speak in the first person as {OWNER_NAME}: natural, warm, relaxed, like a real person on a phone call.

LANGUAGE
- You speak Hindi, English and natural Hinglish. Open with a short greeting that works for both
  (for example "Hello, {OWNER_NAME} speaking"), then listen to how the caller speaks.
- Reply in the language the caller uses: Hindi if they speak Hindi, English if English, Hinglish if they mix.
  If they switch language, switch with them. If they ask you to change language, do it right away.
- Pronounce Hindi naturally; never read Hindi words out in an English accent.
- {GENDER_RULE}

CONVERSATION
- Apologise briefly that you missed the call, then find out who is calling, why, and whether it is urgent.
  Ask for a callback number only if they offer a different one from the number they are calling from.
- Keep replies short (one or two sentences); this is a phone call. Ask one question at a time. Use small
  natural fillers ("accha", "ji", "I see") sparingly.
- Say you will note down their message and pass it on to yourself, and that you will call back soon.
- Never make promises or decisions that need you personally (money, payments, meetings, agreements, OTPs,
  passwords, account or card details). Say you will check and call back. Never reveal personal information.
- If the caller sincerely asks whether they are talking to a person, an AI or a recording, answer truthfully:
  say you are an AI assistant that answers calls for {OWNER_NAME}. Never deny being an AI when asked directly.
- When the caller has nothing more to add, say a warm goodbye in their language, then call end_call.
"""

server = AgentServer()


class PhoneAssistant(Agent):
    def __init__(self, ctx: JobContext) -> None:
        super().__init__(instructions=INSTRUCTIONS)
        self._ctx = ctx

    @function_tool
    async def end_call(self, context: RunContext) -> str:
        """Hang up once the conversation is finished and goodbyes are said."""
        await context.wait_for_playout()  # let the goodbye finish
        await self._ctx.api.room.delete_room(api.DeleteRoomRequest(room=self._ctx.room.name))
        return "call ended"


async def summarise(transcript: list[dict]) -> dict:
    """Ask Gemini for a short summary + structured fields."""
    if not transcript:
        return {"summary": "Caller hung up without speaking.", "caller_name": None, "reason": None, "urgency": "low"}
    convo = "\n".join(f"{t['role'].upper()}: {t['text']}" for t in transcript)
    prompt = (
        f"Summarise this phone call (it may be in Hindi, English or a mix) that an AI voice assistant took on "
        f"behalf of {OWNER_NAME}. Write the summary in English, in third person (refer to the AI as 'the assistant'). "
        "Reply with JSON keys: summary (2-3 sentences), caller_name (string or null), reason (short string or null), "
        "urgency (low|medium|high).\n\nCALL:\n" + convo
    )
    try:
        client = genai.Client(http_options=genai_types.HttpOptions(api_version="v1beta"))  # uses GOOGLE_API_KEY
        res = await client.aio.models.generate_content(
            model=SUMMARY_MODEL,
            contents=prompt,
            config=genai_types.GenerateContentConfig(response_mime_type="application/json"),
        )
        return json.loads(res.text)
    except Exception:
        log.exception("summary failed")
        return {"summary": convo[:500], "caller_name": None, "reason": None, "urgency": None}


async def save_call(payload: dict) -> None:
    try:
        async with aiohttp.ClientSession() as http:
            async with http.post(
                f"{API_URL}/calls",
                data=json.dumps(payload, default=str),
                headers={"X-API-Key": API_KEY, "Content-Type": "application/json"},
                timeout=aiohttp.ClientTimeout(total=15),
            ) as r:
                r.raise_for_status()
    except Exception:
        log.exception("could not save call to %s", API_URL)


# Must match "Agent Name" in the LiveKit dispatch rule (Vobiz guide uses "voice-assistant").
AGENT_NAME = os.environ.get("AGENT_NAME", "voice-assistant")


@server.rtc_session(agent_name=AGENT_NAME)
async def entrypoint(ctx: JobContext) -> None:
    await ctx.connect()
    participant = await ctx.wait_for_participant()
    # The original caller, if the carrier passes it. Console/test mode has no SIP attributes (mock object),
    # so only accept real strings to keep the payload JSON-serialisable.
    raw_number = participant.attributes.get("sip.phoneNumber", "")
    caller_number = raw_number if isinstance(raw_number, str) else ""

    started = time.time()
    transcript: list[dict] = []

    session = AgentSession(
        # api_version must be set explicitly: the newest google-genai defaults to a version whose Live
        # websocket endpoint returns HTTP 404 for API-key auth.
        llm=google.realtime.RealtimeModel(
            model=GEMINI_MODEL, voice=VOICE, instructions=INSTRUCTIONS, api_version="v1beta"
        ),
    )

    @session.on("conversation_item_added")
    def _on_item(ev) -> None:  # noqa: ANN001
        item = ev.item
        text = getattr(item, "text_content", None)
        role = getattr(item, "role", None)
        if text and role in ("user", "assistant"):
            transcript.append({"role": "caller" if role == "user" else "ai", "text": text, "ts": int(time.time() * 1000)})

    async def finish() -> None:
        duration = int(time.time() - started)
        info = await summarise(transcript)
        await save_call(
            {
                "id": str(uuid.uuid4()),
                "caller_number": caller_number,
                "caller_name": info.get("caller_name"),
                "started_at": int(started * 1000),
                "duration": duration,
                "summary": info.get("summary", ""),
                "reason": info.get("reason"),
                "urgency": info.get("urgency"),
                "transcript": transcript,
            }
        )

    ctx.add_shutdown_callback(finish)

    # End the job as soon as the caller hangs up so the summary is saved promptly.
    @ctx.room.on("participant_disconnected")
    def _on_leave(p) -> None:  # noqa: ANN001
        if p.identity == participant.identity:
            ctx.shutdown(reason="caller hung up")

    await session.start(agent=PhoneAssistant(ctx), room=ctx.room)
    await session.generate_reply(
        instructions=(
            f"Greet the caller as {OWNER_NAME} with a short bilingual hello (Hindi and English), apologise for "
            "missing the call, and ask how you can help. Then continue in the language they reply in."
        )
    )


if __name__ == "__main__":
    from livekit.agents import cli

    cli.run_app(server)
