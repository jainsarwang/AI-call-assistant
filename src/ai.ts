// Client for the server/ API that stores calls answered by the AI agent.
// Configure in .env (see .env.example). EXPO_PUBLIC_* values are bundled into the app.

export type TranscriptLine = {role: 'caller' | 'ai'; text: string; ts: number};
export type AiCall = {
  id: string;
  caller_number: string | null;
  caller_name: string | null;
  started_at: number; // ms
  duration: number; // s
  summary: string;
  reason: string | null;
  urgency: string | null;
  transcript: TranscriptLine[];
};

export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/$/, '');
const API_KEY = process.env.EXPO_PUBLIC_API_KEY ?? '';
export const AI_NUMBER = process.env.EXPO_PUBLIC_AI_NUMBER ?? '';
export const AI_RING_SECONDS = 10;

export async function fetchAiCalls(): Promise<AiCall[]> {
  if (!API_URL) return [];
  const res = await fetch(`${API_URL}/calls`, {headers: {'X-API-Key': API_KEY}});
  if (!res.ok) throw new Error(`API ${res.status}`);
  return res.json();
}

const digits = (n?: string | null) => (n ?? '').replace(/\D/g, '');
const sameNumber = (a?: string | null, b?: string | null) => {
  const x = digits(a);
  const y = digits(b);
  return x.length >= 7 && y.length >= 7 && x.slice(-9) === y.slice(-9);
};

/**
 * Find the AI call that belongs to a phone call-log entry. The forwarded call reaches the AI
 * a few seconds after the phone started ringing. Android gives us the number; iOS does not, so
 * without a number we fall back to time proximity alone.
 */
export function matchAiCall(
  entry: {number: string; timestamp: number},
  aiCalls: AiCall[],
  used: Set<string>,
): AiCall | undefined {
  const hasNumber = digits(entry.number).length >= 7;
  return aiCalls.find(a => {
    if (used.has(a.id)) return false;
    const dt = a.started_at - entry.timestamp;
    if (dt < -30_000 || dt > 5 * 60_000) return false;
    return hasNumber && digits(a.caller_number).length >= 7 ? sameNumber(entry.number, a.caller_number) : true;
  });
}

// Conditional call forwarding "when unanswered" via standard GSM codes (carrier dependent).
export const enableForwardUrl = (num: string, secs = AI_RING_SECONDS) => {
  const timer = Math.min(30, Math.max(5, Math.round(secs / 5) * 5)); // carriers allow 5-30s in 5s steps
  const code = '**61*' + num + '*11*' + timer + '#';
  return 'tel:' + encodeURIComponent(code);
};
export const disableForwardUrl = () => `tel:${encodeURIComponent('##61#')}`;
