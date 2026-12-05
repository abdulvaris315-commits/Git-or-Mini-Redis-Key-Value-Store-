import { useState, useRef, useEffect, useMemo, FormEvent, KeyboardEvent } from 'react';
import { Terminal, ArrowRight, Plus, Unplug, Play, ShieldCheck, ShieldAlert } from 'lucide-react';
import {
  RedisState,
  formatRespVisible,
} from '../../engine/redisEngine';

interface RedisCliTabProps {
  redisState: RedisState;
  nowMs: number;
  onRunCommand: (cmd: string, clientAddr?: string) => void;
  onSimulateRaceCondition: (key: string, finalValue: number, clientAddr: string) => void;
}

interface TcpClient {
  id: string;
  addr: string;
  connectedAt: number;
  requests: number;
}

interface ConcurrencyTrace {
  id: string;
  clientAddr: string;
  op: 'INCR' | 'DECR';
  readVal: number;
  wroteVal: number;
  lostUpdate: boolean;
}

const QUICK_REDIS_COMMANDS = [
  'PING',
  'SET user:42 "ada"',
  'GET user:42',
  'INCR page:views',
  'DECR page:views',
  'EXPIRE user:42 45',
  'TTL user:42',
  'EXISTS user:42',
  'KEYS *',
  'DEL user:42',
  'CONFIG SET maxmemory 4',
  'CONFIG SET maxmemory-policy noeviction',
];

export function RedisCliTab({
  redisState,
  nowMs,
  onRunCommand,
  onSimulateRaceCondition,
}: RedisCliTabProps) {
  const [rightView, setRightView] = useState<'wire' | 'sockets'>('wire');
  const [cmdInput, setCmdInput] = useState('');
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const [clients, setClients] = useState<TcpClient[]>([
    { id: 'c1', addr: '127.0.0.1:54210', connectedAt: Date.now() - 48000, requests: 5 },
    { id: 'c2', addr: '127.0.0.1:54214', connectedAt: Date.now() - 31000, requests: 4 },
    { id: 'c3', addr: '127.0.0.1:54219', connectedAt: Date.now() - 12000, requests: 0 },
  ]);
  const [activeClientAddr, setActiveClientAddr] = useState('127.0.0.1:54210');

  // Concurrency simulator controls
  const [useMutexLock, setUseMutexLock] = useState(true);
  const [targetKey, setTargetKey] = useState('page:views');
  const [burstOp, setBurstOp] = useState<'INCR' | 'DECR'>('INCR');
  const [concurrencyTraces, setConcurrencyTraces] = useState<ConcurrencyTrace[]>([]);
  const [lastBurstSummary, setLastBurstSummary] = useState<{
    mode: 'locked' | 'unlocked';
    startVal: number;
    expectedVal: number;
    actualVal: number;
    ops: number;
  } | null>(null);

  const cliEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    cliEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [redisState.wireLog.length]);

  const orderedEntries = useMemo(() => {
    // lruOrder is [LRU ... MRU]; show MRU first in table
    return [...redisState.lruOrder]
      .reverse()
      .map((k) => redisState.store[k])
      .filter(Boolean);
  }, [redisState.lruOrder, redisState.store]);

  const runFromActiveClient = (cmd: string) => {
    onRunCommand(cmd, activeClientAddr);
    setClients((prev) =>
      prev.map((c) => (c.addr === activeClientAddr ? { ...c, requests: c.requests + 1 } : c))
    );
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = cmdInput.trim();
    if (!trimmed) return;
    setCmdHistory((prev) => [trimmed, ...prev].slice(0, 50));
    setHistoryIdx(-1);
    runFromActiveClient(trimmed);
    setCmdInput('');
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (cmdHistory.length === 0) return;
      const next = Math.min(historyIdx + 1, cmdHistory.length - 1);
      setHistoryIdx(next);
      setCmdInput(cmdHistory[next]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setCmdInput('');
      } else {
        const next = historyIdx - 1;
        setHistoryIdx(next);
        setCmdInput(cmdHistory[next]);
      }
    }
  };

  const handleConnectSocket = () => {
    const port = 54220 + Math.floor(Math.random() * 4000);
    const addr = `127.0.0.1:${port}`;
    setClients((prev) => [
      ...prev,
      { id: `c-${Date.now()}`, addr, connectedAt: Date.now(), requests: 0 },
    ]);
    setActiveClientAddr(addr);
  };

  const handleCloseSocket = (addr: string) => {
    setClients((prev) => {
      const remaining = prev.filter((c) => c.addr !== addr);
      if (addr === activeClientAddr && remaining.length > 0) {
        setActiveClientAddr(remaining[0].addr);
      }
      return remaining;
    });
  };

  const handleRunConcurrentBurst = () => {
    const activeSockets = clients.length > 0 ? clients : [{ id: 'tmp', addr: '127.0.0.1:54210', connectedAt: Date.now(), requests: 0 }];
    const existingRaw = redisState.store[targetKey]?.value;
    const startVal = existingRaw && /^-?\d+$/.test(existingRaw) ? parseInt(existingRaw, 10) : 0;
    const delta = burstOp === 'INCR' ? 1 : -1;
    const opCount = Math.max(4, activeSockets.length * 2);

    if (useMutexLock) {
      const traces: ConcurrencyTrace[] = [];
      let curr = startVal;
      for (let i = 0; i < opCount; i++) {
        const sock = activeSockets[i % activeSockets.length];
        const nextVal = curr + delta;
        traces.push({
          id: `t-${Date.now()}-${i}`,
          clientAddr: sock.addr,
          op: burstOp,
          readVal: curr,
          wroteVal: nextVal,
          lostUpdate: false,
        });
        curr = nextVal;
        onRunCommand(`${burstOp} ${targetKey}`, sock.addr);
      }
      setClients((prev) =>
        prev.map((c, idx) => ({
          ...c,
          requests: c.requests + Math.floor(opCount / activeSockets.length) + (idx < opCount % activeSockets.length ? 1 : 0),
        }))
      );
      setConcurrencyTraces(traces);
      setLastBurstSummary({
        mode: 'locked',
        startVal,
        expectedVal: startVal + delta * opCount,
        actualVal: curr,
        ops: opCount,
      });
    } else {
      // Simulate unsynchronized threads reading stale values before writing back
      const traces: ConcurrencyTrace[] = [];
      let sharedVal = startVal;
      for (let i = 0; i < opCount; i += 2) {
        const s1 = activeSockets[i % activeSockets.length];
        const s2 = activeSockets[(i + 1) % activeSockets.length];
        const staleRead = sharedVal;
        const write1 = staleRead + delta;
        traces.push({
          id: `t-${Date.now()}-${i}`,
          clientAddr: s1.addr,
          op: burstOp,
          readVal: staleRead,
          wroteVal: write1,
          lostUpdate: false,
        });
        if (i + 1 < opCount) {
          // Thread 2 read the same stale value before Thread 1 wrote back -> lost update!
          const write2 = staleRead + delta;
          traces.push({
            id: `t-${Date.now()}-${i + 1}`,
            clientAddr: s2.addr,
            op: burstOp,
            readVal: staleRead,
            wroteVal: write2,
            lostUpdate: true,
          });
          sharedVal = write2;
        } else {
          sharedVal = write1;
        }
      }
      onSimulateRaceCondition(targetKey, sharedVal, activeSockets[0].addr);
      setConcurrencyTraces(traces);
      setLastBurstSummary({
        mode: 'unlocked',
        startVal,
        expectedVal: startVal + delta * opCount,
        actualVal: sharedVal,
        ops: opCount,
      });
    }
  };

  const recentFrames = useMemo(
    () => [...redisState.wireLog].reverse().slice(0, 12),
    [redisState.wireLog]
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
      {/* Left: Interactive redis-cli Terminal */}
      <section className="lg:col-span-6 glass-panel rounded-2xl flex flex-col min-h-[620px] max-h-[76vh] overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Terminal className="w-4 h-4 text-sky-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-100 font-mono whitespace-nowrap">
              redis-cli
            </h2>
            <span className="text-xs text-slate-400 font-mono truncate tabular-nums">
              {activeClientAddr} · {orderedEntries.length} keys
            </span>
          </div>
          <span className="text-xs text-slate-400 font-mono whitespace-nowrap tabular-nums">
            maxmemory {redisState.maxmemory === 0 ? '∞' : redisState.maxmemory} · {redisState.policy}
          </span>
        </div>

        {/* Quick-run command chips */}
        <div className="px-5 py-2.5 border-b border-white/[0.06] bg-white/[0.015] flex flex-wrap items-center gap-1.5">
          {QUICK_REDIS_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => runFromActiveClient(cmd)}
              className="px-2.5 py-1 text-[11.5px] font-mono text-slate-300 hover:text-white bg-white/[0.045] hover:bg-sky-500/15 border border-white/[0.08] hover:border-sky-400/35 rounded-md transition-all duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
            >
              {cmd}
            </button>
          ))}
        </div>

        {/* Terminal Transcript */}
        <div className="flex-1 overflow-y-auto px-5 py-4 font-mono text-[12.5px] leading-relaxed space-y-3 bg-[#06090f]/60">
          {redisState.wireLog.length === 0 ? (
            <div className="text-slate-500 text-xs py-6">
              Connected to 127.0.0.1:6379. Execute a command above or type <span className="text-slate-300">PING</span>.
            </div>
          ) : (
            redisState.wireLog.map((frame) => (
              <div key={frame.id} className="space-y-1">
                <div className="flex items-start gap-2 text-slate-200">
                  <span className="text-sky-400 select-none shrink-0">127.0.0.1:6379&gt;</span>
                  <span className="break-all">{frame.commandText}</span>
                </div>
                <pre
                  className={`pl-6 whitespace-pre-wrap break-all font-mono text-[12px] ${
                    frame.isError ? 'text-rose-400' : 'text-emerald-300'
                  }`}
                >
                  {frame.humanReply}
                </pre>
                {frame.evictedKeys.length > 0 && (
                  <div className="pl-6 text-[11px] text-amber-300">
                    EVICTED ({redisState.policy}): {frame.evictedKeys.join(', ')}
                  </div>
                )}
              </div>
            ))
          )}
          <div ref={cliEndRef} />
        </div>

        {/* Input */}
        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2.5 px-5 py-3 border-t border-white/[0.08] bg-[#080c14]/90"
        >
          <span className="font-mono text-xs text-sky-400 select-none shrink-0">127.0.0.1:6379&gt;</span>
          <input
            type="text"
            value={cmdInput}
            onChange={(e) => setCmdInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="SET session:k1 hello EX 60"
            aria-label="Redis CLI command input"
            className="flex-1 bg-transparent font-mono text-[13px] text-slate-100 placeholder:text-slate-600 focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-md transition-all duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
          >
            Send
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </form>
      </section>

      {/* Right: Live RESP Wire & Keyspace / TCP Socket & Concurrency Simulator */}
      <section className="lg:col-span-6 glass-panel rounded-2xl flex flex-col min-h-[620px] max-h-[76vh] overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-1 p-0.5 bg-white/[0.05] border border-white/[0.08] rounded-lg">
            <button
              type="button"
              onClick={() => setRightView('wire')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                rightView === 'wire'
                  ? 'bg-white/[0.14] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              RESP Wire &amp; Keyspace
            </button>
            <button
              type="button"
              onClick={() => setRightView('sockets')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                rightView === 'sockets'
                  ? 'bg-white/[0.14] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              TCP Sockets &amp; Concurrency
            </button>
          </div>
          <span className="text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
            {rightView === 'wire'
              ? `${redisState.wireLog.length} frames`
              : `${clients.length} sockets open`}
          </span>
        </div>

        {rightView === 'wire' ? (
          <div className="flex-1 flex flex-col min-h-0">
            {/* Top half: Live RESP Wire Frames */}
            <div className="flex-1 min-h-0 flex flex-col border-b border-white/[0.08]">
              <div className="flex items-center justify-between px-5 py-2.5 border-b border-white/[0.06] bg-white/[0.015]">
                <h3 className="text-xs font-semibold text-slate-200">Live RESP2 Wire Stream</h3>
                <span className="text-[11px] font-mono text-slate-400">
                  CRLF-delimited frames (\r\n)
                </span>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05] bg-[#06090f]/55">
                {recentFrames.length === 0 ? (
                  <div className="px-5 py-6 text-xs text-slate-500">
                    Run any command to inspect client request and server reply RESP bytes.
                  </div>
                ) : (
                  recentFrames.map((frame) => (
                    <div key={frame.id} className="px-5 py-2.5 space-y-1.5 font-mono text-[11.5px]">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span>{frame.clientAddr}</span>
                        <span className="tabular-nums">
                          TX {frame.requestBytes}B · RX {frame.responseBytes}B
                        </span>
                      </div>
                      <div className="flex items-start gap-2">
                        <span className="text-sky-400 shrink-0 select-none">C→S</span>
                        <code className="text-slate-200 break-all">
                          {formatRespVisible(frame.requestResp)}
                        </code>
                      </div>
                      <div className="flex items-start gap-2">
                        <span
                          className={`shrink-0 select-none ${
                            frame.isError ? 'text-rose-400' : 'text-emerald-400'
                          }`}
                        >
                          S→C
                        </span>
                        <code
                          className={`break-all ${
                            frame.isError ? 'text-rose-300' : 'text-emerald-200'
                          }`}
                        >
                          {formatRespVisible(frame.responseResp)}
                        </code>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Bottom half: Active Keyspace Table */}
            <div className="h-[46%] flex flex-col min-h-[210px]">
              <div className="flex items-center justify-between px-5 py-2.5 border-b border-white/[0.06] bg-white/[0.015]">
                <h3 className="text-xs font-semibold text-slate-200">Active Keyspace</h3>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {orderedEntries.length} / {redisState.maxmemory === 0 ? '∞' : redisState.maxmemory} keys
                </span>
              </div>
              <div className="flex-1 overflow-auto">
                {orderedEntries.length === 0 ? (
                  <div className="px-5 py-6 text-xs text-slate-500">
                    Keyspace empty. Run <span className="font-mono text-slate-300">SET key value</span>.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse font-mono text-xs">
                    <thead>
                      <tr className="border-b border-white/[0.07] text-[11px] text-slate-400">
                        <th className="py-2 pl-5 pr-2 font-medium">LRU</th>
                        <th className="py-2 px-2 font-medium">Key</th>
                        <th className="py-2 px-2 font-medium">Value</th>
                        <th className="py-2 px-2 font-medium text-right">TTL</th>
                        <th className="py-2 pl-2 pr-5 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {orderedEntries.map((entry, idx) => {
                        const remSec =
                          entry.expiresAt === null
                            ? null
                            : Math.max(0, Math.ceil((entry.expiresAt - nowMs) / 1000));
                        return (
                          <tr key={entry.key} className="hover:bg-white/[0.025]">
                            <td className="py-2 pl-5 pr-2 text-slate-400 tabular-nums whitespace-nowrap">
                              #{idx + 1}
                              {idx === 0 ? ' MRU' : idx === orderedEntries.length - 1 ? ' LRU' : ''}
                            </td>
                            <td className="py-2 px-2 text-sky-300">{entry.key}</td>
                            <td className="py-2 px-2 text-slate-200 max-w-[140px] truncate">
                              {entry.value}
                            </td>
                            <td
                              className={`py-2 px-2 text-right tabular-nums whitespace-nowrap ${
                                remSec !== null && remSec <= 15
                                  ? 'text-amber-300'
                                  : 'text-slate-400'
                              }`}
                            >
                              {remSec === null ? '∞ (-1)' : `${remSec}s`}
                            </td>
                            <td className="py-2 pl-2 pr-5 text-right whitespace-nowrap space-x-2">
                              <button
                                type="button"
                                onClick={() => runFromActiveClient(`GET ${entry.key}`)}
                                className="text-[11px] text-sky-300 hover:text-sky-200 cursor-pointer"
                              >
                                GET
                              </button>
                              <button
                                type="button"
                                onClick={() => runFromActiveClient(`DEL ${entry.key}`)}
                                className="text-[11px] text-rose-400 hover:text-rose-300 cursor-pointer"
                              >
                                DEL
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* TCP Socket & Concurrency Simulator */
          <div className="flex-1 flex flex-col min-h-0 overflow-y-auto divide-y divide-white/[0.08]">
            {/* Connected TCP Client Sockets */}
            <div className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-100">Connected TCP Sockets</h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Select a client socket to route CLI commands or spawn concurrent worker threads
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleConnectSocket}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.09] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Connect Client
                </button>
              </div>

              <div className="divide-y divide-white/[0.05] border border-white/[0.07] rounded-xl overflow-hidden bg-[#06090f]/55">
                {clients.map((c) => {
                  const isActive = c.addr === activeClientAddr;
                  return (
                    <div
                      key={c.id}
                      className={`flex items-center justify-between gap-3 px-4 py-2.5 text-xs font-mono ${
                        isActive ? 'bg-sky-500/12' : 'hover:bg-white/[0.025]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveClientAddr(c.addr)}
                        className="flex items-center gap-3 text-left flex-1 min-w-0 cursor-pointer"
                      >
                        <span className={isActive ? 'text-sky-300 font-medium' : 'text-slate-200'}>
                          {c.addr}
                        </span>
                        <span className="text-slate-500">→ 127.0.0.1:6379</span>
                        <span className="text-slate-400 tabular-nums">
                          {c.requests} cmds
                        </span>
                        {isActive && (
                          <span className="text-[11px] text-sky-300">Active CLI</span>
                        )}
                      </button>
                      {clients.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleCloseSocket(c.addr)}
                          title="Close TCP socket"
                          className="p-1 text-slate-500 hover:text-rose-400 transition-colors cursor-pointer"
                        >
                          <Unplug className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Concurrent INCR / DECR Simulator */}
            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-100">
                    Concurrent INCR / DECR Thread Contention
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Compare serialized <span className="font-mono text-slate-300">threading.Lock</span> against unlocked read-modify-write races
                  </p>
                </div>
                <div className="flex items-center gap-1 p-0.5 bg-white/[0.05] border border-white/[0.08] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setUseMutexLock(true)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      useMutexLock ? 'bg-emerald-500/20 text-emerald-200' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Mutex Lock
                  </button>
                  <button
                    type="button"
                    onClick={() => setUseMutexLock(false)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      !useMutexLock ? 'bg-rose-500/20 text-rose-200' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Unlocked Race
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="text"
                  value={targetKey}
                  onChange={(e) => setTargetKey(e.target.value)}
                  aria-label="Counter key"
                  className="w-36 bg-[#06090f]/80 border border-white/[0.1] rounded-md px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-400/50"
                />
                <div className="flex items-center gap-0.5 p-0.5 bg-white/[0.05] border border-white/[0.08] rounded-md">
                  {(['INCR', 'DECR'] as const).map((op) => (
                    <button
                      key={op}
                      type="button"
                      onClick={() => setBurstOp(op)}
                      className={`px-2.5 py-1 text-xs font-mono rounded transition-colors cursor-pointer ${
                        burstOp === op ? 'bg-white/[0.14] text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {op}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleRunConcurrentBurst}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-md transition-all duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  Run {Math.max(4, clients.length * 2)}x Burst
                </button>
              </div>

              {lastBurstSummary && (
                <div className="font-mono text-xs bg-[#06090f]/65 border border-white/[0.08] rounded-xl p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                    <span
                      className={
                        lastBurstSummary.actualVal === lastBurstSummary.expectedVal
                          ? 'text-emerald-300 font-medium'
                          : 'text-rose-400 font-medium'
                      }
                    >
                      {lastBurstSummary.actualVal === lastBurstSummary.expectedVal
                        ? 'ATOMIC: 0 lost updates'
                        : `RACE DETECTED: ${Math.abs(lastBurstSummary.expectedVal - lastBurstSummary.actualVal)} lost updates`}
                    </span>
                    <span className="text-slate-400 tabular-nums">
                      start {lastBurstSummary.startVal} → expected {lastBurstSummary.expectedVal} · actual{' '}
                      <span className="text-slate-100">{lastBurstSummary.actualVal}</span>
                    </span>
                  </div>

                  <div className="space-y-1 max-h-44 overflow-y-auto text-[11.5px]">
                    {concurrencyTraces.map((tr) => (
                      <div
                        key={tr.id}
                        className="flex items-center justify-between gap-2 text-slate-300 tabular-nums"
                      >
                        <span className="text-slate-400">{tr.clientAddr}</span>
                        <span>
                          {tr.op} {targetKey}: read {tr.readVal} → write {tr.wroteVal}
                        </span>
                        <span className={tr.lostUpdate ? 'text-rose-400' : 'text-emerald-400'}>
                          {tr.lostUpdate ? 'STALE OVERWRITE' : 'OK'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
