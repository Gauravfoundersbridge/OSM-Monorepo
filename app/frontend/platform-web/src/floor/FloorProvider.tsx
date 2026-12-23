import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FloorApi, FloorApiError, isOffline } from './lib/api';
import {
  loadDevice,
  loadSession,
  makePinCheck,
  saveDevice,
  saveSession,
  verifyPinCheck,
  type StoredDevice,
  type StoredSession,
} from './lib/credentials';
import { mergeTasks, Outbox, syncBlocked, type SyncOutcome } from './lib/outbox';
import {
  FloorCtx,
  type CachedBoot,
  type FloorState,
  type Notice,
  type RecordInput,
} from './floor-state';
import { createStore, type FloorStore } from './lib/store';
import { DEFAULT_POLICY, type OutboxEvent } from './lib/types';

interface ProviderProps {
  children: ReactNode;
  api?: FloorApi;
  store?: FloorStore;
  /** Tests turn the background timers off. */
  timers?: boolean;
}

export function FloorProvider({
  children,
  api: apiProp,
  store: storeProp,
  timers = true,
}: ProviderProps) {
  const [device, setDevice] = useState<StoredDevice | null>(() => loadDevice());
  const [session, setSession] = useState<StoredSession | null>(() => loadSession());
  const [locked, setLocked] = useState(false);
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [boot, setBoot] = useState<CachedBoot | null>(null);
  const [events, setEvents] = useState<OutboxEvent[]>([]);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const lastActivity = useRef(Date.now());
  const credsRef = useRef({ device, session });
  credsRef.current = { device, session };
  const api = useMemo(
    () =>
      apiProp ??
      new FloorApi(() => ({
        deviceToken: credsRef.current.device?.deviceToken ?? null,
        sessionToken: credsRef.current.session?.sessionToken ?? null,
      })),
    [apiProp],
  );
  const store = useMemo(() => storeProp ?? createStore(), [storeProp]);
  const policy = boot?.policy ?? DEFAULT_POLICY;
  const policyRef = useRef(policy);
  policyRef.current = policy;
  const outbox = useMemo(() => new Outbox(store, () => policyRef.current.maxSyncBatch), [store]);

  const reloadOutbox = useCallback(async () => {
    setEvents(await store.listEvents());
    setLastSyncAt(await outbox.lastSyncAt());
  }, [store, outbox]);

  // ------------------------------------------------------------ credentials
  const updateDevice = useCallback((d: StoredDevice | null) => {
    saveDevice(d);
    credsRef.current = { ...credsRef.current, device: d };
    setDevice(d);
  }, []);
  const updateSession = useCallback((s: StoredSession | null) => {
    saveSession(s);
    credsRef.current = { ...credsRef.current, session: s };
    setSession(s);
    if (!s) setLocked(false);
  }, []);

  const handleError = useCallback(
    (error: unknown): string => {
      if (isOffline(error)) {
        setOnline(false);
        return 'No connection to the warehouse server. Your work is saved on this device.';
      }
      if (error instanceof FloorApiError) {
        setOnline(true);
        if (
          ['DEVICE_UNKNOWN', 'DEVICE_REVOKED', 'DEVICE_TOKEN_EXPIRED'].includes(error.code ?? '')
        ) {
          updateSession(null);
          updateDevice(null);
          setNotice({ kind: 'error', text: error.message.replace(/^[A-Z_]+:\s*/, '') });
        } else if (error.code === 'SESSION_INVALID') {
          updateSession(null);
          setNotice({ kind: 'error', text: error.message.replace(/^[A-Z_]+:\s*/, '') });
        } else if (error.code === 'SESSION_IDLE_LOCKED') {
          setLocked(true);
        }
        return error.message.replace(/^[A-Z_]+:\s*/, '');
      }
      return error instanceof Error ? error.message : 'Something went wrong';
    },
    [updateDevice, updateSession],
  );

  // ------------------------------------------------------------ data
  const saveBoot = useCallback(
    async (next: CachedBoot) => {
      await store.set('boot', next);
      setBoot(next);
    },
    [store],
  );

  const refresh = useCallback(async () => {
    const s = credsRef.current.session;
    if (!s) return;
    const cached = (await store.get<CachedBoot>('boot')) ?? null;
    const since = cached?.mastersAt;
    const res = await api.bootstrap(since);
    setOnline(true);
    const merge = <T extends { id: string }>(old: T[], changed: T[]) => {
      const byId = new Map(old.map((x) => [x.id, x]));
      for (const x of changed) byId.set(x.id, x);
      return [...byId.values()];
    };
    const masters =
      res.masters.full || !cached
        ? res.masters
        : {
            full: false,
            skus: merge(cached.masters.skus, res.masters.skus),
            bins: merge(cached.masters.bins, res.masters.bins),
            reasons: res.masters.reasons,
          };
    await saveBoot({
      userId: s.user.userId,
      location: res.location,
      policy: res.policy,
      masters,
      tasks: res.tasks,
      packing: res.packing ?? cached?.packing ?? null,
      returns: res.returns ?? cached?.returns ?? null,
      mastersAt: res.serverTime,
      tasksAt: res.serverTime,
    });
  }, [api, store, saveBoot]);

  const syncingRef = useRef(false);
  const syncNow = useCallback(
    async (quiet = false): Promise<SyncOutcome | null> => {
      const s = credsRef.current.session;
      if (!s || syncingRef.current) return null;
      syncingRef.current = true;
      setSyncing(true);
      try {
        const cached = await store.get<CachedBoot>('boot');
        const outcome = await outbox.sync(api, s.user.userId, cached?.tasksAt);
        setOnline(true);
        if (cached && outcome.tasks)
          await saveBoot({
            ...cached,
            tasks: mergeTasks(cached.tasks, outcome.tasks),
            tasksAt: outcome.serverTime,
          });
        if (outcome.rejected.length)
          setNotice({
            kind: 'error',
            text: `${outcome.rejected.length} action(s) were refused by the server. See Exceptions.`,
          });
        else if (outcome.warnings.length)
          setNotice({ kind: 'warning', text: outcome.warnings.map((w) => w.warning).join(' · ') });
        else if (!quiet && outcome.sent)
          setNotice({ kind: 'info', text: `Sent ${outcome.sent} action(s)` });
        return outcome;
      } catch (error) {
        const message = handleError(error);
        if (!quiet && !isOffline(error)) setNotice({ kind: 'error', text: message });
        return null;
      } finally {
        syncingRef.current = false;
        setSyncing(false);
        await reloadOutbox();
      }
    },
    [api, outbox, store, saveBoot, handleError, reloadOutbox],
  );

  // ------------------------------------------------------------ actions
  const register = useCallback(
    async (code: string) => {
      const res = await api.register(code);
      updateDevice({
        deviceId: res.deviceId,
        label: res.label,
        locationId: res.locationId,
        stationId: res.stationId,
        tokenExpiresAt: res.tokenExpiresAt,
        deviceToken: res.deviceToken,
      });
      setNotice({ kind: 'info', text: `Registered as ${res.label}` });
    },
    [api, updateDevice],
  );

  const signIn = useCallback(
    async (employeeCode: string, pin: string) => {
      const res = await api.login(employeeCode, pin);
      updateSession({
        sessionToken: res.sessionToken,
        sessionId: res.sessionId,
        expiresAt: res.expiresAt,
        user: res.user,
        pinCheck: await makePinCheck(pin),
      });
      setLocked(false);
      setNotice(null);
      lastActivity.current = Date.now();
      try {
        await refresh();
        await syncNow(true);
      } catch (error) {
        handleError(error);
      }
    },
    [api, updateSession, refresh, syncNow, handleError],
  );

  const localFailures = useRef(0);
  const unlock = useCallback(
    async (pin: string) => {
      const s = credsRef.current.session;
      if (!s) return;
      try {
        await api.unlock(pin);
        setOnline(true);
      } catch (error) {
        if (!isOffline(error)) {
          handleError(error);
          throw error;
        }
        // Offline: check the PIN against the hash made at sign-in; too many misses end the shift.
        setOnline(false);
        if (!(await verifyPinCheck(pin, s.pinCheck))) {
          localFailures.current++;
          if (localFailures.current >= policyRef.current.pinMaxFailures) {
            localFailures.current = 0;
            updateSession(null);
            setNotice({ kind: 'error', text: 'Too many wrong PINs. Sign in again when online.' });
          }
          throw new Error('Employee code or PIN is wrong');
        }
      }
      localFailures.current = 0;
      lastActivity.current = Date.now();
      setLocked(false);
    },
    [api, handleError, updateSession],
  );

  const signOut = useCallback(
    async (reason?: string) => {
      try {
        if (credsRef.current.session) await api.logout();
      } catch {
        /* offline or already ended: the token is dropped here either way */
      }
      updateSession(null);
      if (reason) setNotice({ kind: 'info', text: reason });
    },
    [api, updateSession],
  );

  const record = useCallback(
    async (input: RecordInput) => {
      const d = credsRef.current.device;
      const s = credsRef.current.session;
      if (!d || !s) throw new Error('Not signed in');
      const event = await outbox.add({ ...input, deviceId: d.deviceId, userId: s.user.userId });
      await reloadOutbox();
      void syncNow(true);
      return event;
    },
    [outbox, reloadOutbox, syncNow],
  );

  const dismissException = useCallback(
    async (id: string) => {
      await outbox.dismiss(id);
      await reloadOutbox();
    },
    [outbox, reloadOutbox],
  );

  const rotateToken = useCallback(async () => {
    const d = credsRef.current.device;
    if (!d) return;
    const res = await api.rotateToken();
    updateDevice({ ...d, deviceToken: res.deviceToken, tokenExpiresAt: res.tokenExpiresAt });
  }, [api, updateDevice]);

  // ------------------------------------------------------------ start-up
  useEffect(() => {
    void (async () => {
      setBoot((await store.get<CachedBoot>('boot')) ?? null);
      await reloadOutbox();
      if (credsRef.current.session) {
        try {
          await refresh();
        } catch (error) {
          handleError(error);
        }
        await syncNow(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ------------------------------------------------------------ idle lock and timers
  useEffect(() => {
    const touch = () => {
      lastActivity.current = Date.now();
    };
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  useEffect(() => {
    if (!timers) return;
    const tick = setInterval(() => {
      const t = Date.now();
      setNow(t);
      const s = credsRef.current.session;
      if (!s) return;
      if (Date.parse(s.expiresAt) <= t) {
        void signOut('Your shift session ended. Sign in again.');
        return;
      }
      if (t - lastActivity.current >= policyRef.current.idleLockMinutes * 60_000) setLocked(true);
    }, 15_000);
    return () => clearInterval(tick);
  }, [timers, signOut]);

  useEffect(() => {
    if (!timers || !session || locked) return;
    const sync = setInterval(() => void syncNow(true), 30_000);
    const masters = setInterval(
      () => void refresh().catch(handleError),
      policy.masterRefreshMinutes * 60_000,
    );
    return () => {
      clearInterval(sync);
      clearInterval(masters);
    };
  }, [timers, session, locked, syncNow, refresh, handleError, policy.masterRefreshMinutes]);

  const pending = useMemo(() => events.filter((e) => e.status === 'pending'), [events]);
  const pendingRef = useRef(pending.length);
  pendingRef.current = pending.length;
  useEffect(() => {
    if (!timers || !device) return;
    const beat = async () => {
      let batteryPct: number | undefined;
      try {
        const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number }> };
        if (nav.getBattery) batteryPct = Math.round((await nav.getBattery()).level * 100);
      } catch {
        /* battery API not available */
      }
      try {
        await api.heartbeat({ batteryPct, pendingEvents: pendingRef.current });
        setOnline(true);
      } catch (error) {
        handleError(error);
      }
    };
    void beat();
    const id = setInterval(() => void beat(), 60_000);
    return () => clearInterval(id);
  }, [timers, device, api, handleError]);

  useEffect(() => {
    if (online && session && !locked) void syncNow(true);
  }, [online, session, locked, syncNow]);

  const value: FloorState = {
    device,
    session,
    locked,
    online,
    boot,
    policy,
    pending,
    exceptions: events.filter((e) => e.status === 'rejected'),
    lastSyncAt,
    blocked: syncBlocked(lastSyncAt, policy.offlineBlockHours, now),
    syncing,
    notice,
    persistent: store.persistent,
    api,
    store,
    register,
    signIn,
    unlock,
    lockNow: () => setLocked(true),
    signOut,
    record,
    syncNow,
    refresh,
    dismissException,
    setNotice,
    handleError,
    rotateToken,
  };
  return <FloorCtx.Provider value={value}>{children}</FloorCtx.Provider>;
}
