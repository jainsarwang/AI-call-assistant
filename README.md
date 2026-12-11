# Call Agent

A phone app that tracks your calls and, when you miss one, hands it to an AI voice agent that answers in Hindi or
English as you, then sends you a summary and the full conversation.

- **Call tracker (Android and iOS):** shows who is calling, a live call timer, and your call history with type
  (incoming, outgoing, missed) and duration.
- **AI call answering:** if you don't pick up within about 10 seconds, your carrier forwards the call to a SIP
  number connected to a [LiveKit](https://livekit.io) agent running Gemini Live. The agent talks to the caller.
- **Summary and transcript:** when the call ends, Gemini writes a short summary (caller name, reason, urgency).
  The app shows the call tagged **AI answered**, with the summary and the conversation.

## How it works

```
Caller ─► your phone rings ~10 s ─► carrier "no answer" forward ─► Vobiz number
       ─► Vobiz inbound trunk ─► LiveKit SIP ─► agent/ (Gemini Live, Hindi/English)
       ─► summary + transcript ─► server/ (FastAPI + SQLite) ─► phone app
```

Why carrier forwarding instead of answering on the phone: Android does not give apps the audio of a normal call,
and iOS does not let apps answer calls. Forwarding to a cloud agent works on both.

## What's in the repo

| Path | What it is |
| --- | --- |
| `App.tsx`, `src/ai.ts` | The app UI (React Native, Expo) and the client for the call API |
| `modules/call-tracker/` | Native module. Android (Kotlin): call-state receiver, contact lookup, system call log, incoming-call notification. iOS (Swift): CallKit call-state tracker |
| `agent/` | LiveKit voice agent (Python): Gemini Live conversation, hang-up tool, summary generation |
| `server/` | Small FastAPI and SQLite service that stores AI-handled calls for the app |
| `AI_SETUP.md` | Step-by-step setup for the server, Vobiz and LiveKit, the agent and the app |
| `eas.json` | Cloud build profiles (EAS), so no local Android SDK is needed |

## Quick start

You need Node 20+, Python 3.11+, a [LiveKit Cloud](https://cloud.livekit.io) project, a Gemini API key
([AI Studio](https://aistudio.google.com/apikey)), a Vobiz account with a number, and an Expo account.

1. **Server**
   ```
   cd server
   pip install -r requirements.txt
   $env:API_KEY = "pick-a-secret"            # PowerShell
   python -m uvicorn main:app --host 0.0.0.0 --port 8000
   ```
2. **Agent**
   ```
   cd agent
   python -m venv .venv
   .venv\Scripts\activate
   pip install -r requirements.txt
   copy .env.example .env                    # fill in the values below
   python agent.py dev
   ```
3. **Telephony:** connect Vobiz to LiveKit and create the dispatch rule. Follow [AI_SETUP.md](AI_SETUP.md), section 2.
4. **App**
   ```
   npm install
   copy .env.example .env                    # API URL, API key, the Vobiz number
   npx eas build --profile development --platform android   # one-time; install the APK it gives you
   npx expo start --dev-client               # daily development over Wi-Fi
   ```
   Scan the QR code from the installed dev-build app. It will not open in Expo Go, because the call module is
   native code.
5. **Test the agent first:** call your Vobiz number directly from another phone. Only then turn on forwarding in
   the app (the **Turn on** button in the "AI call assistant" card).

## Configuration

**`agent/.env`**

| Variable | Purpose |
| --- | --- |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Your LiveKit project |
| `GOOGLE_API_KEY` | Gemini API key |
| `AGENT_NAME` | Must equal the Agent Name in the LiveKit dispatch rule (default `voice-assistant`) |
| `OWNER_NAME` | The name the agent speaks as |
| `OWNER_GENDER` | `male`, `female` or empty. Used for Hindi verb forms |
| `API_URL`, `API_KEY` | Where finished calls are saved, and the shared secret |
| `GEMINI_LIVE_MODEL`, `GEMINI_SUMMARY_MODEL`, `GEMINI_VOICE` | Optional model and voice overrides |

**`.env` (app root)**: `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_API_KEY` (same secret as the server), and
`EXPO_PUBLIC_AI_NUMBER` (your Vobiz number, international format). Restart Expo after changing it.

**Server:** `API_KEY` (required) and `DB_PATH` (optional, default `calls.db`).

## Behaviour notes

- The agent greets in Hindi and English, then follows the caller's language, including mid-call switches.
- It will not make commitments or share OTPs, payment, account or personal details. It says it will check and call
  back.
- It speaks as the owner, but if a caller sincerely asks whether they are talking to an AI, it says so.
- The agent ends the call itself when the conversation is finished, and ends it when the caller hangs up.
- AI calls are matched to your phone's call history by caller number and time. If a call isn't in the phone's own
  log, it still appears from the AI record.

## Limits

- **iOS:** apps cannot read caller numbers or the call log, so iOS tracks call state and duration only while the app
  is running, and matches AI calls by time.
- **Carrier forwarding:** the no-answer timer is 5 to 30 seconds in 5-second steps, so "10 s" is a request. Some
  carriers, plans and trial telephony accounts restrict forwarded calls.
- **Calls you decline** use the carrier's separate "busy" rule, and a phone that is off uses the "unreachable" rule.
  The app only sets up the no-answer rule.
- **Google Play** restricts the call-log permission, so this suits personal or side-loaded use.
- **Security:** `EXPO_PUBLIC_API_KEY` is bundled into the app, so it only stops casual access. Use HTTPS if the
  server is public.
- **Privacy and consent:** transcribing and summarising calls is regulated in many places. Check the rules where you
  and your callers are.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| App shows "Cannot find native module 'CallTracker'" | Opened in Expo Go, or the installed APK was built before the module was included. Rebuild with EAS and reinstall |
| Agent crashes with "Failed to connect to Gemini Live (HTTP 404)" | The Live API version must be set explicitly. `agent.py` sets `api_version="v1beta"` |
| Call drops immediately | `sip:` left in the Vobiz URI, number not on the LiveKit inbound trunk, or the Vobiz gateway not in Allowed Addresses |
| Call connects but nobody answers | Agent not running, or `AGENT_NAME` does not match the dispatch rule |
| Calls don't show in the app | Server not reachable from the phone (check `EXPO_PUBLIC_API_URL`, firewall, same Wi-Fi) or `API_KEY` mismatch |

## Tech

React Native 0.88 and Expo SDK 58 (TypeScript), Kotlin and Swift native modules (Expo Modules API), LiveKit Agents
1.8 with Gemini Live, Gemini Flash for summaries, FastAPI and SQLite, Vobiz SIP, EAS Build.
