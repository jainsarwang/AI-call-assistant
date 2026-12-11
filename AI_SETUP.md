# AI call assistant setup

```
Caller ──► your phone rings ~10 s ──(carrier "no answer" forward)──► Vobiz number
        ──► LiveKit SIP ──► agent/ (Gemini Live) ──► summary + transcript ──► server/ ──► phone app
```

## 1. Server (stores AI calls for the app)
```
cd server
pip install -r requirements.txt
set API_KEY=pick-a-secret            # PowerShell: $env:API_KEY="pick-a-secret"
uvicorn main:app --host 0.0.0.0 --port 8000
```
The phone must reach it: same Wi-Fi LAN IP while testing (allow port 8000 in the Windows firewall), or host it
(Railway/Fly/a VPS) or tunnel it (`ngrok http 8000`) for use away from home. Use HTTPS when it is public.

## 2. LiveKit + Vobiz (telephony)
Following https://www.vobiz.ai/docs/guides/ai-voice-agent/inbound (Pattern A, SIP platforms). You need a Vobiz
account with balance and a LiveKit Cloud project. Flow:
`caller -> Vobiz number -> Vobiz INBOUND trunk -> LiveKit SIP -> agent`.

**Step 1: LiveKit Cloud (do this first, you need its SIP host)**
1. Settings > Project: copy the SIP URI (`sip:xxxx.sip.livekit.cloud`). You will use `xxxx.sip.livekit.cloud`
   **without the `sip:` prefix**.
2. Telephony > Trunks > Create new trunk > **Inbound**: Phone Numbers = your Vobiz number in `+91...` format,
   Allowed Addresses = `13.233.44.61/32` (the Vobiz gateway; use `0.0.0.0/0` only while testing). Create it.
3. Telephony > Dispatch Rules > Create: Rule Type **Individual**, Room Prefix `call-`, Match Trunks = the trunk
   above, and under Agent dispatch set Agent Name **`voice-assistant`**. This must equal `AGENT_NAME` in
   `agent/.env` (default `voice-assistant`).

**Step 2: Vobiz Console**
1. Buy a Vobiz phone number if you haven't. This is the number unanswered calls get forwarded to
   (`EXPO_PUBLIC_AI_NUMBER`).
2. **SIP Trunk > Inbound Trunk** > create a trunk: Transport **UDP**, Primary URI = `xxxx.sip.livekit.cloud`
   (hostname only, no `sip:`).
3. Link your Vobiz number to this inbound trunk and save. If the number is attached to a voice application
   (Answer URL), detach it first.

(The older "Outbound Trunk + `inbound_destination` PATCH" route from Vobiz's LiveKit integration page is not
needed; use the Inbound Trunk above.)

If a call drops instantly, check the `sip:` prefix, that the number is on the inbound trunk, and the allowed
addresses. If it connects but nobody answers, the agent isn't running or the agent name doesn't match.

## 3. Agent
```
cd agent
python -m venv .venv && .venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env               # fill in LiveKit, GOOGLE_API_KEY, OWNER_NAME, API_URL, API_KEY
python agent.py dev                  # local testing; use `start` when deployed
```
Test first by calling the Vobiz number directly from another phone, before touching call forwarding.

## 4. Phone app
```
copy .env.example .env               # EXPO_PUBLIC_API_URL, EXPO_PUBLIC_API_KEY (same secret), EXPO_PUBLIC_AI_NUMBER
npx expo start --dev-client
```
No new APK is needed; this is JS-only. Restart Expo after editing `.env`.
In the app, tap **Turn on** in the "AI call assistant" card. The dialer opens with
`**61*<AI number>*11*10#`; press call and wait for the carrier confirmation. **Turn off** dials `##61#`.

## Notes and limits
- Forward-on-no-answer is a carrier feature. The timer is 5-30 s in 5 s steps; 10 s is a request, and real
  ring time varies a little. Some carriers or plans (and some eSIM/VoIP lines) don't support the codes; if the
  codes fail, set "Call forwarding when unanswered" in the phone's Settings > Calls instead.
- If you have carrier voicemail, forwarding replaces it for unanswered calls.
- Calls from a number the carrier doesn't pass through (hidden caller ID) arrive with no number; the app then
  matches them by time only.
- The agent speaks as the owner but says it is an AI if a caller sincerely asks. Recording or transcribing calls
  is regulated in many places; check the consent rules where you and your callers are.
- iOS: forwarding works the same (the codes work there too), but the app can't read caller numbers, so entries
  match by time only.
- `EXPO_PUBLIC_API_KEY` is bundled into the app, so it protects the server only from casual access.
