import { useState, useMemo } from 'react';
import { Play, CheckCircle2, XCircle, ChevronDown, ChevronRight } from 'lucide-react';
import {
  runAutomatedRedisTests,
  RedisTestResult,
  TestCategory,
} from '../../engine/redisTests';

const RESP_FRAME_SPEC = [
  { prefix: '+', type: 'Simple String', wire: '+OK\\r\\n', meaning: 'Status reply without binary payload' },
  { prefix: '-', type: 'Error', wire: '-ERR ...\\r\\n / -OOM ...\\r\\n', meaning: 'Protocol error or maxmemory rejection' },
  { prefix: ':', type: 'Integer', wire: ':42\\r\\n', meaning: 'Counts, INCR/DECR result, TTL seconds' },
  { prefix: '$', type: 'Bulk String', wire: '$5\\r\\nhello\\r\\n / $-1\\r\\n', meaning: 'Binary-safe string or null (-1)' },
  { prefix: '*', type: 'Array', wire: '*3\\r\\n$3\\r\\nSET\\r\\n...', meaning: 'Client commands & multi-key replies' },
];

const COMMAND_SPEC = [
  { syntax: 'PING [msg]', reply: '+PONG or $<len>', complexity: 'O(1)', note: 'Liveness check / echo' },
  { syntax: 'SET k v [EX s]', reply: '+OK or -OOM', complexity: 'O(1)', note: 'Store value, optional TTL in seconds, updates LRU' },
  { syntax: 'GET k', reply: '$<len> or $-1', complexity: 'O(1)', note: 'Fetch value, lazy expiry check, promotes to MRU' },
  { syntax: 'DEL / DELETE k...', reply: ':<removed>', complexity: 'O(N)', note: 'Delete one or more keys and clear expiry' },
  { syntax: 'EXISTS k...', reply: ':<count>', complexity: 'O(N)', note: 'Count live keys present in store' },
  { syntax: 'INCR / DECR k', reply: ':<newval>', complexity: 'O(1)', note: 'Atomic signed 64-bit integer update under lock' },
  { syntax: 'EXPIRE k s', reply: ':1 or :0', complexity: 'O(1)', note: 'Attach relative expiration deadline in seconds' },
  { syntax: 'TTL k', reply: ':<sec> / -1 / -2', complexity: 'O(1)', note: 'Remaining TTL (-1 persistent, -2 missing)' },
  { syntax: 'KEYS [glob]', reply: '*<n> ...', complexity: 'O(N)', note: 'Scan keyspace matching * and ? wildcards' },
  { syntax: 'CONFIG SET p v', reply: '+OK or -ERR', complexity: 'O(1)*', note: 'Tune maxmemory cap & noeviction / allkeys-lru' },
  { syntax: 'BGREWRITEAOF', reply: '+Background...', complexity: 'O(N)', note: 'Compact appendonly.aof to minimal live SET/EXPIRE' },
  { syntax: 'SAVE', reply: '+OK', complexity: 'O(N)', note: 'Flush atomic snapshot of active keyspace to disk' },
];

export function RedisProtocolTestsTab() {
  const [results, setResults] = useState<RedisTestResult[]>(() => runAutomatedRedisTests());
  const [filter, setFilter] = useState<'all' | TestCategory>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [runCount, setRunCount] = useState(1);

  const handleRunTests = () => {
    setResults(runAutomatedRedisTests());
    setRunCount((c) => c + 1);
  };

  const filtered = useMemo(
    () => (filter === 'all' ? results : results.filter((r) => r.category === filter)),
    [results, filter]
  );

  const passedCount = useMemo(() => results.filter((r) => r.passed).length, [results]);
  const totalMs = useMemo(
    () => Math.round(results.reduce((sum, r) => sum + r.durationMs, 0) * 100) / 100,
    [results]
  );

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
      {/* Left: Documented RESP2 Command Protocol */}
      <section className="xl:col-span-5 glass-panel rounded-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.08]">
          <h2 className="text-sm font-semibold text-slate-100">RESP2 Command Protocol</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            TCP framing specification (CRLF-terminated) and supported command semantics
          </p>
        </div>

        {/* Wire Types */}
        <div className="px-5 py-3.5 border-b border-white/[0.08] space-y-2.5">
          <div className="text-xs font-medium text-slate-300">Wire Data Types</div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse font-mono text-[11.5px]">
              <thead>
                <tr className="border-b border-white/[0.07] text-slate-400">
                  <th className="py-1.5 pr-2 font-medium">Byte</th>
                  <th className="py-1.5 px-2 font-medium">Type</th>
                  <th className="py-1.5 pl-2 font-medium">Example Frame</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {RESP_FRAME_SPEC.map((row) => (
                  <tr key={row.prefix}>
                    <td className="py-1.5 pr-2 text-sky-300 font-semibold">{row.prefix}</td>
                    <td className="py-1.5 px-2 text-slate-200 whitespace-nowrap">{row.type}</td>
                    <td className="py-1.5 pl-2 text-slate-400 break-all">{row.wire}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Command Matrix */}
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-5 py-2.5 border-b border-white/[0.06] bg-white/[0.015] flex items-center justify-between">
            <span className="text-xs font-medium text-slate-300">Command Reference</span>
            <span className="text-[11px] font-mono text-slate-500">12 commands</span>
          </div>
          <div className="flex-1 overflow-auto max-h-[430px]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-white/[0.07] text-[11px] text-slate-400 font-mono">
                  <th className="py-2 pl-5 pr-2 font-medium">Command</th>
                  <th className="py-2 px-2 font-medium">Reply</th>
                  <th className="py-2 pl-2 pr-5 font-medium text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {COMMAND_SPEC.map((cmd) => (
                  <tr key={cmd.syntax} className="hover:bg-white/[0.025]">
                    <td className="py-2 pl-5 pr-2 align-top">
                      <div className="font-mono text-sky-300 whitespace-nowrap">{cmd.syntax}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">{cmd.note}</div>
                    </td>
                    <td className="py-2 px-2 font-mono text-[11px] text-emerald-300 align-top whitespace-nowrap">
                      {cmd.reply}
                    </td>
                    <td className="py-2 pl-2 pr-5 font-mono text-[11px] text-slate-400 text-right align-top tabular-nums whitespace-nowrap">
                      {cmd.complexity}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Right: Automated Test Suite Runner */}
      <section className="xl:col-span-7 glass-panel rounded-2xl flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.08]">
          <div>
            <div className="flex items-center gap-3">
              <h2 className="text-sm font-semibold text-slate-100">Automated Test Suite</h2>
              <span className="font-mono text-xs tabular-nums text-emerald-300">
                {passedCount}/{results.length} passed
              </span>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {totalMs.toFixed(2)} ms · run #{runCount}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Live assertions executed directly against the Mini Redis engine (downloadable TCP unittest in source tab)
            </p>
          </div>

          <button
            type="button"
            onClick={handleRunTests}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-all duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            Run All Tests
          </button>
        </div>

        {/* Category Filter Bar */}
        <div className="px-5 py-2.5 border-b border-white/[0.07] bg-white/[0.015] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-0.5 bg-white/[0.04] border border-white/[0.08] rounded-lg">
            {(
              [
                { id: 'all', label: 'All Suites' },
                { id: 'protocol', label: 'Protocol & CRUD' },
                { id: 'ttl-concurrency', label: 'TTL & Concurrency' },
                { id: 'persistence-lru', label: 'AOF & LRU' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 text-[11.5px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  filter === tab.id
                    ? 'bg-white/[0.14] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            Showing {filtered.length} assertions
          </span>
        </div>

        {/* Test List */}
        <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06] bg-[#06090f]/55 max-h-[600px]">
          {filtered.map((test) => {
            const isOpen = expandedId === test.id;
            return (
              <div key={test.id}>
                <button
                  type="button"
                  onClick={() => setExpandedId(isOpen ? null : test.id)}
                  className="w-full flex items-center justify-between gap-3 px-5 py-3 text-left hover:bg-white/[0.03] transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    )}
                    {test.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    )}
                    <span className="text-xs font-medium text-slate-100 truncate">
                      {test.name}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] tabular-nums">
                    <span className={test.passed ? 'text-emerald-300' : 'text-rose-400'}>
                      {test.passed ? 'PASS' : 'FAIL'}
                    </span>
                    <span className="text-slate-400 w-14 text-right">
                      {test.durationMs.toFixed(2)}ms
                    </span>
                  </div>
                </button>

                {isOpen && (
                  <div className="px-12 pb-3.5 pt-1 space-y-1.5 font-mono text-[11.5px] bg-white/[0.015] border-t border-white/[0.04]">
                    <div className="text-slate-400">
                      Trace: <span className="text-slate-200">{test.commandSummary}</span>
                    </div>
                    <div className="text-slate-400">
                      Expected: <span className="text-sky-300 break-all">{test.expected}</span>
                    </div>
                    <div className="text-slate-400">
                      Actual:{' '}
                      <span className={test.passed ? 'text-emerald-300 break-all' : 'text-rose-300 break-all'}>
                        {test.actual}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
