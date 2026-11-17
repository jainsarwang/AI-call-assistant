import { requireNativeModule } from 'expo';

export type CallType = 'incoming' | 'outgoing' | 'missed' | 'rejected' | 'voicemail' | 'other';
export type CallEntry = {
  id: string;
  number: string;
  name: string | null;
  type: CallType;
  timestamp: number;
  duration: number;
};
export type CallEvent = { number: string | null; name?: string | null };

type Events = {
  callRinging(e: CallEvent): void;
  callAnswered(e: CallEvent): void;
  callEnded(e: CallEvent): void;
};

// The native module is itself an event emitter (expo-modules-core).
const CallTracker = requireNativeModule<{
  getHistory(limit: number): Promise<CallEntry[]>;
  addListener<K extends keyof Events>(name: K, cb: Events[K]): { remove(): void };
}>('CallTracker');

export default CallTracker;
