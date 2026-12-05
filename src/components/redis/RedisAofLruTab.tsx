import { useState, useEffect, useMemo, useRef } from 'react';
import { RotateCcw, Minimize2, Play, StepForward, Plus, AlertTriangle, CheckCircle2 } from 'lucide-react';
import {
  RedisState,
  EvictionPolicy,
  formatRespVisible,
  executeRedisCommand,
} from '../../engine/redisEngine';

interface RedisAofLruTabProps {
  redisState: RedisState;
  nowMs: number;
  onRunCommand: (cmd: string, clientAddr?: string) => void;
  onReplaceState: (next: RedisState) => void;
}

export function RedisAofLruTab({
  redisState,
  nowMs,
  onRunCommand,
  onReplaceState,
}: RedisAofLruTabProps) {
  const [insertCounter, setInsertCounter] = useState(1);

  // Crash & Replay step-by-step state
  const [replayMode, setReplayMode] = useState<'idle' | 'crashed' | 'replaying' | 'done'>('idle');
  const [replayCursor, setReplayCursor] = useState(0);
  const [replayAuto, setReplayAuto] = useState(false);
  const [replaySnapshotAof, setReplaySnapshotAof] = useState(redisState.aofLog);
  const replayStateRef = useRef<RedisState>(redisState);

  useEffect(() => {
    replayStateRef.current = redisState;
  }, [redisState]);

  const totalAofBytes = useMemo(
    () => redisState.aofLog.reduce((sum, f) => sum + f.byteLength, 0),
    [redisState.aofLog]
  );

  const orderedEntries = useMemo(() => {
    // lruOrder: [LRU ... MRU]. Display MRU (#1) at top, LRU (next eviction victim) at bottom.
    return [...redisState.lruOrder]
      .reverse()
      .map((k) => redisState.store[k])
      .filter(Boolean);
  }, [redisState.lruOrder, redisState.store]);

  const lastOomFrame = useMemo(() => {
    const latest = redisState.wireLog[redisState.wireLog.length - 1];
    if (latest && latest.responseResp.startsWith('-OOM')) return latest;
    return null;
  }, [redisState.wireLog]);

  const startCrashSimulation = () => {
    const snapshot = [...redisState.aofLog];
    setReplaySnapshotAof(snapshot);
    setReplayCursor(0);
    setReplayMode('crashed');
    setReplayAuto(false);

    // Clear volatile RAM while preserving appendonly.aof on disk
    const crashedState: RedisState = {
      ...redisState,
      store: {},
      lruOrder: [],
    };
    replayStateRef.current = crashedState;
    onReplaceState(crashedState);
  };

  const stepReplayFrame = () => {
    if (replayCursor >= replaySnapshotAof.length) {
      setReplayAuto(false);
      setReplayMode('done');
      return;
    }
    const frame = replaySnapshotAof[replayCursor];
    const { nextState } = executeRedisCommand(replayStateRef.current, frame.commandText, {
      clientAddr: 'aof-replay',
      recordAof: false,
      recordWire: false,
    });
    // Preserve exact disk AOF during replay
    const synced: RedisState = { ...nextState, aofLog: replaySnapshotAof };
    replayStateRef.current = synced;
    onReplaceState(synced);

    const nextIdx = replayCursor + 1;
    setReplayCursor(nextIdx);
    if (nextIdx >= replaySnapshotAof.length) {
      setReplayAuto(false);
      setReplayMode('done');
    } else {
      setReplayMode('replaying');
    }
  };

  useEffect(() => {
    if (!replayAuto) return;
    if (replayCursor >= replaySnapshotAof.length) {
      setReplayAuto(false);
      setReplayMode('done');
      return;
    }
    const timer = window.setTimeout(() => {
      stepReplayFrame();
    }, 340);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayAuto, replayCursor, replaySnapshotAof]);

  const handlePolicyChange = (policy: EvictionPolicy) => {
    onRunCommand(`CONFIG SET maxmemory-policy ${policy}`, '127.0.0.1:6379');
  };

  const handleMaxMemoryChange = (cap: number) => {
    onRunCommand(`CONFIG SET maxmemory ${cap}`, '127.0.0.1:6379');
  };

  const handleInsertTestKey = () => {
    const key = `cache:k${insertCounter}`;
    const val = `payload_${insertCounter}`;
    setInsertCounter((n) => n + 1);
    onRunCommand(`SET ${key} "${val}"`, '127.0.0.1:6379');
  };

  const lruVictimKey = redisState.lruOrder[0] ?? null;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
      {/* Left: Live AOF Log Viewer, Crash Recovery & BGREWRITEAOF */}
      <section className="xl:col-span-6 glass-panel rounded-2xl flex flex-col min-h-[620px] max-h-[78vh] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.08]">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-sm font-semibold text-slate-100 font-mono">appendonly.aof</h2>
              <span className="text-xs text-slate-400 font-mono tabular-nums">
                {redisState.aofLog.length} frames · {totalAofBytes} bytes
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Mutating RESP commands fsynced to disk for crash recovery
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={startCrashSimulation}
              disabled={redisState.aofLog.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-200 bg-amber-500/12 hover:bg-amber-500/20 disabled:opacity-40 border border-amber-400/30 rounded-lg transition-all duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Simulate Crash &amp; Replay AOF
            </button>
            <button
              type="button"
              onClick={() => {
                setReplayMode('idle');
                setReplayAuto(false);
                onRunCommand('BGREWRITEAOF', '127.0.0.1:6379');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-all duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              BGREWRITEAOF
            </button>
          </div>
        </div>

        {/* Crash Recovery Control Strip */}
        {replayMode !== 'idle' && (
          <div className="px-5 py-3 border-b border-white/[0.08] bg-amber-500/[0.06] flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs space-y-0.5">
              <div className="font-medium text-slate-100 flex items-center gap-2">
                {replayMode === 'done' ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>AOF recovery complete ({replaySnapshotAof.length} frames replayed)</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>
                      {replayMode === 'crashed'
                        ? 'Process crashed: volatile RAM wiped to 0 keys'
                        : `Replaying frame ${replayCursor} of ${replaySnapshotAof.length}`}
                    </span>
                  </>
                )}
              </div>
              <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                Restored keys: {orderedEntries.length} · Progress: {replayCursor}/{replaySnapshotAof.length}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {replayMode !== 'done' ? (
                <>
                  <button
                    type="button"
                    onClick={stepReplayFrame}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.1] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <StepForward className="w-3.5 h-3.5" />
                    Step Frame
                  </button>
                  <button
                    type="button"
                    onClick={() => setReplayAuto((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {replayAuto ? 'Pause' : 'Auto Replay'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setReplayMode('idle')}
                  className="px-3 py-1 text-xs font-medium text-slate-300 hover:text-white bg-white/[0.06] border border-white/[0.09] rounded-md cursor-pointer"
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>
        )}

        {/* BGREWRITEAOF Compaction Stats */}
        {redisState.lastRewrite && (
          <div className="px-5 py-2.5 border-b border-white/[0.07] bg-sky-500/[0.05] flex flex-wrap items-center justify-between gap-2 font-mono text-xs tabular-nums">
            <span className="text-sky-300 font-medium">BGREWRITEAOF Compacted</span>
            <span className="text-slate-300">
              {redisState.lastRewrite.beforeBytes}B → {redisState.lastRewrite.afterBytes}B ·{' '}
              {redisState.lastRewrite.beforeFrames} → {redisState.lastRewrite.afterFrames} frames ·{' '}
              <span className="text-emerald-300">
                -{redisState.lastRewrite.savedBytes}B ({redisState.lastRewrite.savedPercent}% saved)
              </span>
            </span>
          </div>
        )}

        {/* Raw AOF Frame Stream */}
        <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05] bg-[#06090f]/60 font-mono text-[11.5px]">
          {redisState.aofLog.length === 0 ? (
            <div className="px-5 py-8 text-xs text-slate-500 font-sans">
              No mutating commands logged yet. Run SET, INCR, DEL, or EXPIRE to append RESP frames to{' '}
              <span className="font-mono text-slate-300">appendonly.aof</span>.
            </div>
          ) : (
            redisState.aofLog.map((frame, idx) => {
              const isReplayed = replayMode !== 'idle' && idx < replayCursor;
              const isNextReplay = replayMode !== 'idle' && replayMode !== 'done' && idx === replayCursor;
              return (
                <div
                  key={frame.id}
                  className={`px-5 py-2.5 transition-colors ${
                    isNextReplay
                      ? 'bg-amber-500/15'
                      : isReplayed
                        ? 'bg-emerald-500/[0.06]'
                        : 'hover:bg-white/[0.02]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 tabular-nums">
                    <span>
                      #{frame.seq} · offset {frame.byteOffset}B · {frame.byteLength}B
                    </span>
                    <span className="text-slate-200">{frame.commandText}</span>
                  </div>
                  <div className="mt-1 text-slate-300 break-all">
                    {formatRespVisible(frame.respPayload)}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Right: LRU maxmemory Controls, Keyspace Recency Table & Eviction Log */}
      <section className="xl:col-span-6 glass-panel rounded-2xl flex flex-col min-h-[620px] max-h-[78vh] overflow-hidden">
        {/* maxmemory & Policy Controls */}
        <div className="px-5 py-4 border-b border-white/[0.08] space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">LRU Memory Cap &amp; Eviction</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Backed by OrderedDict recency tracking (GET/SET/INCR promotes key to MRU #1)
              </p>
            </div>
            <button
              type="button"
              onClick={handleInsertTestKey}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-100 bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.1] rounded-lg transition-all duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Insert Key (SET)
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {/* maxmemory selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400 font-mono">maxmemory</span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {orderedEntries.length} / {redisState.maxmemory === 0 ? 'Unlimited' : `${redisState.maxmemory} keys`}
                </span>
              </div>
              <div className="flex items-center gap-1 p-0.5 bg-white/[0.04] border border-white/[0.08] rounded-lg">
                {[3, 4, 5, 8, 0].map((cap) => (
                  <button
                    key={cap}
                    type="button"
                    onClick={() => handleMaxMemoryChange(cap)}
                    className={`flex-1 py-1 text-xs font-mono rounded-md transition-colors tabular-nums cursor-pointer ${
                      redisState.maxmemory === cap
                        ? 'bg-white/[0.15] text-white font-medium'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {cap === 0 ? '∞' : cap}
                  </button>
                ))}
              </div>
            </div>

            {/* maxmemory-policy selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400 font-mono">maxmemory-policy</span>
                <span className="font-mono text-slate-300">{redisState.policy}</span>
              </div>
              <div className="flex items-center gap-1 p-0.5 bg-white/[0.04] border border-white/[0.08] rounded-lg">
                {(['allkeys-lru', 'noeviction'] as EvictionPolicy[]).map((pol) => (
                  <button
                    key={pol}
                    type="button"
                    onClick={() => handlePolicyChange(pol)}
                    className={`flex-1 py-1 text-xs font-mono rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      redisState.policy === pol
                        ? pol === 'noeviction'
                          ? 'bg-rose-500/20 text-rose-200 font-medium'
                          : 'bg-sky-500/20 text-sky-200 font-medium'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {pol}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {lastOomFrame && (
            <div className="px-3.5 py-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 font-mono text-xs text-rose-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="font-medium text-rose-300">
                  OOM Rejected ({lastOomFrame.commandText})
                </div>
                <div className="text-[11px] text-rose-200/85 break-all mt-0.5">
                  {formatRespVisible(lastOomFrame.responseResp)}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Ordered Keyspace Table (MRU -> LRU) */}
        <div className="flex-1 min-h-0 flex flex-col border-b border-white/[0.08]">
          <div className="flex items-center justify-between px-5 py-2.5 border-b border-white/[0.06] bg-white/[0.015]">
            <h3 className="text-xs font-semibold text-slate-200">Keyspace LRU Order (MRU → LRU)</h3>
            {lruVictimKey && (
              <button
                type="button"
                onClick={() => onRunCommand(`GET ${lruVictimKey}`, '127.0.0.1:6379')}
                className="text-[11px] font-mono text-sky-300 hover:text-sky-200 cursor-pointer"
              >
                Touch LRU ({lruVictimKey})
              </button>
            )}
          </div>

          <div className="flex-1 overflow-auto">
            {orderedEntries.length === 0 ? (
              <div className="px-5 py-6 text-xs text-slate-500">
                {replayMode === 'crashed'
                  ? 'Volatile keyspace cleared. Step or auto-replay appendonly.aof to recover.'
                  : 'No active keys in memory.'}
              </div>
            ) : (
              <table className="w-full text-left border-collapse font-mono text-xs">
                <thead>
                  <tr className="border-b border-white/[0.07] text-[11px] text-slate-400">
                    <th className="py-2 pl-5 pr-2 font-medium">Rank</th>
                    <th className="py-2 px-2 font-medium">Key</th>
                    <th className="py-2 px-2 font-medium">Value</th>
                    <th className="py-2 px-2 font-medium text-right">TTL</th>
                    <th className="py-2 pl-2 pr-5 font-medium text-right">Recency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {orderedEntries.map((entry, idx) => {
                    const isMru = idx === 0;
                    const isLru = idx === orderedEntries.length - 1;
                    const remSec =
                      entry.expiresAt === null
                        ? null
                        : Math.max(0, Math.ceil((entry.expiresAt - nowMs) / 1000));
                    return (
                      <tr key={entry.key} className="hover:bg-white/[0.025]">
                        <td className="py-2 pl-5 pr-2 text-slate-400 tabular-nums whitespace-nowrap">
                          #{idx + 1}
                        </td>
                        <td className="py-2 px-2 text-sky-300">{entry.key}</td>
                        <td className="py-2 px-2 text-slate-200 max-w-[130px] truncate">
                          {entry.value}
                        </td>
                        <td className="py-2 px-2 text-right text-slate-400 tabular-nums">
                          {remSec === null ? '∞' : `${remSec}s`}
                        </td>
                        <td className="py-2 pl-2 pr-5 text-right whitespace-nowrap">
                          {isMru ? (
                            <span className="text-[11px] text-emerald-300">MRU</span>
                          ) : isLru ? (
                            <button
                              type="button"
                              onClick={() => onRunCommand(`GET ${entry.key}`, '127.0.0.1:6379')}
                              className="text-[11px] text-amber-300 hover:text-amber-200 cursor-pointer"
                            >
                              LRU · Touch
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onRunCommand(`GET ${entry.key}`, '127.0.0.1:6379')}
                              className="text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
                            >
                              Touch
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Eviction Events Log */}
        <div className="h-[34%] min-h-[165px] flex flex-col">
          <div className="flex items-center justify-between px-5 py-2.5 border-b border-white/[0.06] bg-white/[0.015]">
            <h3 className="text-xs font-semibold text-slate-200">Eviction Events</h3>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              {redisState.evictionEvents.length} evicted
            </span>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05] bg-[#06090f]/55 font-mono text-[11.5px]">
            {redisState.evictionEvents.length === 0 ? (
              <div className="px-5 py-5 text-xs text-slate-500 font-sans">
                No evictions yet. Lower <span className="font-mono text-slate-300">maxmemory</span> or click{' '}
                <span className="font-mono text-slate-300">Insert Key (SET)</span> under{' '}
                <span className="font-mono text-slate-300">allkeys-lru</span>.
              </div>
            ) : (
              redisState.evictionEvents.map((ev) => (
                <div key={ev.id} className="px-5 py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-amber-300 font-medium">EVICTED </span>
                    <span className="text-slate-100">{ev.evictedKey}</span>
                    <span className="text-slate-500"> = &quot;{ev.evictedValue}&quot;</span>
                  </div>
                  <span className="text-[11px] text-slate-400 truncate max-w-[180px]">
                    by {ev.triggeredByCommand}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
