import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AppState,
  FlatList,
  PermissionsAndroid,
  type Permission,
  Platform,
  Pressable,
  RefreshControl,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import CallTracker from './modules/call-tracker';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';

type CallType = 'incoming' | 'outgoing' | 'missed' | 'rejected' | 'voicemail' | 'other';
type CallEntry = {
  id: string;
  number: string;
  name: string | null;
  type: CallType;
  timestamp: number; // ms
  duration: number; // seconds
};
type Live = {state: 'ringing' | 'active'; number: string | null; name: string | null; since: number};

const FILTERS: Array<'all' | CallType> = ['all', 'incoming', 'outgoing', 'missed'];

const COLORS: Record<string, string> = {
  incoming: '#22a559',
  outgoing: '#2f7cf6',
  missed: '#e5484d',
  rejected: '#e5484d',
  voicemail: '#8e6bd8',
  other: '#888',
};
const ICONS: Record<string, string> = {incoming: '↙', outgoing: '↗', missed: '✕', rejected: '⊘', voicemail: '✉', other: '•'};

export function formatDuration(sec: number): string {
  if (!sec) return '0s';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return [h ? `${h}h` : '', m ? `${m}m` : '', s || (!h && !m) ? `${s}s` : ''].filter(Boolean).join(' ');
}

function formatWhen(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  const time = d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  if (d.toDateString() === today.toDateString()) return `Today, ${time}`;
  const y = new Date(today.getTime() - 86400000);
  if (d.toDateString() === y.toDateString()) return `Yesterday, ${time}`;
  return `${d.toLocaleDateString([], {day: 'numeric', month: 'short'})}, ${time}`;
}

async function requestAndroidPermissions(): Promise<boolean> {
  const P = PermissionsAndroid.PERMISSIONS;
  const wanted: Permission[] = [P.READ_PHONE_STATE, P.READ_CALL_LOG, P.READ_CONTACTS];
  if (Number(Platform.Version) >= 33) wanted.push('android.permission.POST_NOTIFICATIONS' as Permission);
  const res = await PermissionsAndroid.requestMultiple(wanted);
  return res[P.READ_CALL_LOG] === 'granted' && res[P.READ_PHONE_STATE] === 'granted';
}

export default function App() {
  const [history, setHistory] = useState<CallEntry[]>([]);
  const [filter, setFilter] = useState<'all' | CallType>('all');
  const [live, setLive] = useState<Live | null>(null);
  const [now, setNow] = useState(Date.now());
  const [granted, setGranted] = useState(Platform.OS === 'ios');
  const [refreshing, setRefreshing] = useState(false);
  const liveRef = useRef<Live | null>(null);
  liveRef.current = live;

  const load = useCallback(async () => {
    try {
      setHistory(await CallTracker.getHistory(500));
    } catch {
      /* permission missing */
    }
  }, []);

  const init = useCallback(async () => {
    if (Platform.OS === 'android') {
      const ok = await requestAndroidPermissions();
      setGranted(ok);
      if (!ok) return;
    }
    load();
  }, [load]);

  useEffect(() => {
    init();
  }, [init]);

  useEffect(() => {
    const subs = [
      CallTracker.addListener('callRinging', (e: any) =>
        setLive({state: 'ringing', number: e.number, name: e.name, since: Date.now()}),
      ),
      CallTracker.addListener('callAnswered', () =>
        setLive(l => ({state: 'active', number: l?.number ?? null, name: l?.name ?? null, since: Date.now()})),
      ),
      CallTracker.addListener('callEnded', () => {
        setLive(null);
        // The system call log is written a moment after the call ends.
        setTimeout(load, 1500);
      }),
    ];
    const appSub = AppState.addEventListener('change', s => s === 'active' && load());
    return () => {
      subs.forEach(s => s.remove());
      appSub.remove();
    };
  }, [load]);

  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);

  const data = useMemo(
    () => (filter === 'all' ? history : history.filter(h => h.type === filter)),
    [history, filter],
  );
  const totalSecs = useMemo(() => history.reduce((a, h) => a + h.duration, 0), [history]);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.root}>
        <Text style={styles.title}>Call Tracker</Text>

        {live && (
          <View style={[styles.live, {backgroundColor: live.state === 'ringing' ? '#2f7cf6' : '#22a559'}]}>
            <Text style={styles.liveLabel}>{live.state === 'ringing' ? 'Incoming call…' : 'On call'}</Text>
            <Text style={styles.liveName}>
              {live.name || live.number || (Platform.OS === 'ios' ? 'Caller hidden by iOS' : 'Unknown caller')}
            </Text>
            {!!live.name && !!live.number && <Text style={styles.liveNum}>{live.number}</Text>}
            <Text style={styles.liveTimer}>{formatDuration(Math.floor((now - live.since) / 1000))}</Text>
          </View>
        )}

        {!granted && (
          <Pressable style={styles.banner} onPress={init}>
            <Text style={styles.bannerText}>
              Phone, call-log and contacts permissions are required. Tap to grant.
            </Text>
          </Pressable>
        )}

        {Platform.OS === 'ios' && (
          <Text style={styles.note}>
            iOS does not share caller numbers or the system call log with apps. Calls are tracked (type, time,
            duration) only while this app is running.
          </Text>
        )}

        <View style={styles.stats}>
          <Stat label="Calls" value={String(history.length)} />
          <Stat label="Missed" value={String(history.filter(h => h.type === 'missed').length)} />
          <Stat label="Talk time" value={formatDuration(totalSecs)} />
        </View>

        <View style={styles.filters}>
          {FILTERS.map(f => (
            <Pressable key={f} onPress={() => setFilter(f)} style={[styles.chip, filter === f && styles.chipOn]}>
              <Text style={[styles.chipText, filter === f && styles.chipTextOn]}>{f}</Text>
            </Pressable>
          ))}
        </View>

        <FlatList
          data={data}
          keyExtractor={i => i.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor="#fff"
              onRefresh={async () => {
                setRefreshing(true);
                await load();
                setRefreshing(false);
              }}
            />
          }
          ListEmptyComponent={<Text style={styles.empty}>No calls yet</Text>}
          renderItem={({item}) => (
            <View style={styles.row}>
              <Text style={[styles.icon, {color: COLORS[item.type]}]}>{ICONS[item.type]}</Text>
              <View style={styles.rowMain}>
                <Text style={styles.rowName} numberOfLines={1}>
                  {item.name || item.number || 'Unknown'}
                </Text>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {item.name && item.number ? `${item.number} · ` : ''}
                  <Text style={{color: COLORS[item.type]}}>{item.type}</Text> · {formatWhen(item.timestamp)}
                </Text>
              </View>
              <Text style={styles.dur}>{item.duration ? formatDuration(item.duration) : '—'}</Text>
            </View>
          )}
        />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const Stat = ({label, value}: {label: string; value: string}) => (
  <View style={styles.stat}>
    <Text style={styles.statVal}>{value}</Text>
    <Text style={styles.statLabel}>{label}</Text>
  </View>
);

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: '#111', paddingHorizontal: 16},
  title: {color: '#fff', fontSize: 26, fontWeight: '700', marginVertical: 12},
  live: {borderRadius: 16, padding: 16, marginBottom: 12, alignItems: 'center'},
  liveLabel: {color: '#fff', opacity: 0.85, fontSize: 13},
  liveName: {color: '#fff', fontSize: 24, fontWeight: '700', marginTop: 4},
  liveNum: {color: '#fff', opacity: 0.85, marginTop: 2},
  liveTimer: {color: '#fff', fontSize: 18, marginTop: 6, fontVariant: ['tabular-nums']},
  banner: {backgroundColor: '#3a2a10', padding: 12, borderRadius: 10, marginBottom: 12},
  bannerText: {color: '#ffcf70'},
  note: {color: '#888', fontSize: 12, marginBottom: 12},
  stats: {flexDirection: 'row', gap: 8, marginBottom: 12},
  stat: {flex: 1, backgroundColor: '#1c1c1e', borderRadius: 12, padding: 12},
  statVal: {color: '#fff', fontSize: 18, fontWeight: '700'},
  statLabel: {color: '#888', fontSize: 12, marginTop: 2},
  filters: {flexDirection: 'row', gap: 8, marginBottom: 8},
  chip: {paddingVertical: 6, paddingHorizontal: 14, borderRadius: 16, backgroundColor: '#1c1c1e'},
  chipOn: {backgroundColor: '#fff'},
  chipText: {color: '#ccc', textTransform: 'capitalize'},
  chipTextOn: {color: '#111', fontWeight: '600'},
  row: {flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#333'},
  icon: {fontSize: 20, width: 32, textAlign: 'center'},
  rowMain: {flex: 1, marginHorizontal: 8},
  rowName: {color: '#fff', fontSize: 16, fontWeight: '500'},
  rowSub: {color: '#888', fontSize: 12, marginTop: 2},
  dur: {color: '#ddd', fontSize: 14, fontVariant: ['tabular-nums']},
  empty: {color: '#777', textAlign: 'center', marginTop: 40},
});
