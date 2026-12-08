import { useState } from 'react';
import { Play, Layers } from 'lucide-react';
import {
  BENCHMARK_COMPARISON_ROWS,
  COMPARISON_ENVIRONMENT,
  LiveBenchmarkResult,
  LiveWorkloadId,
  runLiveEngineBenchmark,
} from '../../engine/redisBenchmarks';

const WORKLOAD_OPTIONS: Array<{ id: LiveWorkloadId; label: string }> = [
  { id: 'set-64b', label: '100% SET (64B)' },
  { id: 'get-64b', label: '100% GET (64B)' },
  { id: 'mixed-80-20', label: '80/20 GET/SET' },
  { id: 'incr-counter', label: 'INCR Counter' },
  { id: 'lru-churn', label: 'LRU Churn (cap 256)' },
];

export function RedisBenchmarkTab() {
  const [selectedWorkload, setSelectedWorkload] = useState<LiveWorkloadId>('mixed-80-20');
  const [opCount, setOpCount] = useState<number>(5000);
  const [aofEnabled, setAofEnabled] = useState<boolean>(false);
  const [liveResults, setLiveResults] = useState<LiveBenchmarkResult[]>(() => [
    runLiveEngineBenchmark('set-64b', 3000, false),
    runLiveEngineBenchmark('get-64b', 3000, false),
    runLiveEngineBenchmark('mixed-80-20', 3000, false),
  ]);

  const handleRunSingle = () => {
    const res = runLiveEngineBenchmark(selectedWorkload, opCount, aofEnabled);
    setLiveResults((prev) => [res, ...prev.filter((r) => !(r.workloadId === res.workloadId && r.aofEnabled === res.aofEnabled))].slice(0, 8));
  };

  const handleRunAllWorkloads = () => {
    const batch = WORKLOAD_OPTIONS.map((w) => runLiveEngineBenchmark(w.id, opCount, aofEnabled));
    setLiveResults(batch);
  };

  const maxComparisonOps = Math.max(
    ...BENCHMARK_COMPARISON_ROWS.map((r) => Math.max(r.redisOps, r.miniRedisOps))
  );

  return (
    <div className="space-y-5">
      {/* Section 1: Live In-Browser Engine Benchmark Harness */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-white/[0.08]">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Live Engine Benchmark Harness</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Executes timed workloads directly on the in-browser RESP2 &amp; LRU engine (download <span className="font-mono text-slate-300">bench_miniredis.py</span> for localhost TCP sockets)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRunSingle}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] rounded-lg transition-all duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Run Selected
            </button>
            <button
              type="button"
              onClick={handleRunAllWorkloads}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-all duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              Run All 5 Workloads
            </button>
          </div>
        </div>

        {/* Workload Configuration Strip */}
        <div className="px-5 py-3 border-b border-white/[0.07] bg-white/[0.015] flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1 p-0.5 bg-white/[0.04] border border-white/[0.08] rounded-lg">
            {WORKLOAD_OPTIONS.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setSelectedWorkload(w.id)}
                className={`px-2.5 py-1 text-[11.5px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  selectedWorkload === w.id
                    ? 'bg-white/[0.14] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-1 p-0.5 bg-white/[0.04] border border-white/[0.08] rounded-lg">
              {[2000, 5000, 10000].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setOpCount(n)}
                  className={`px-2.5 py-1 text-[11px] font-mono rounded-md transition-colors tabular-nums cursor-pointer ${
                    opCount === n ? 'bg-white/[0.14] text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {n.toLocaleString()} ops
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-0.5 bg-white/[0.04] border border-white/[0.08] rounded-lg">
              {[
                { val: false, label: 'AOF Off' },
                { val: true, label: 'AOF Append' },
              ].map((opt) => (
                <button
                  key={String(opt.val)}
                  type="button"
                  onClick={() => setAofEnabled(opt.val)}
                  className={`px-2.5 py-1 text-[11px] font-mono rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    aofEnabled === opt.val
                      ? 'bg-sky-500/20 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Live Benchmark Results Table */}
        <div className="overflow-x-auto bg-[#06090f]/55">
          <table className="w-full text-left border-collapse font-mono text-xs">
            <thead>
              <tr className="border-b border-white/[0.07] text-[11px] text-slate-400">
                <th className="py-2.5 pl-5 pr-3 font-medium">Workload</th>
                <th className="py-2.5 px-3 font-medium">AOF</th>
                <th className="py-2.5 px-3 font-medium text-right">Ops</th>
                <th className="py-2.5 px-3 font-medium text-right">Elapsed</th>
                <th className="py-2.5 px-3 font-medium text-right">Throughput</th>
                <th className="py-2.5 px-3 font-medium text-right">p50 (µs)</th>
                <th className="py-2.5 px-3 font-medium text-right">p95 (µs)</th>
                <th className="py-2.5 px-3 font-medium text-right">p99 (µs)</th>
                <th className="py-2.5 pl-3 pr-5 font-medium text-right">AOF / Evict</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] tabular-nums">
              {liveResults.map((row) => (
                <tr key={`${row.workloadId}-${row.aofEnabled}-${row.totalMs}`} className="hover:bg-white/[0.025]">
                  <td className="py-2.5 pl-5 pr-3 text-slate-100 whitespace-nowrap">{row.workloadLabel}</td>
                  <td className="py-2.5 px-3 text-slate-400 whitespace-nowrap">
                    {row.aofEnabled ? 'append' : 'off'}
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-300">{row.operations.toLocaleString()}</td>
                  <td className="py-2.5 px-3 text-right text-slate-400">{row.totalMs.toFixed(1)} ms</td>
                  <td className="py-2.5 px-3 text-right text-sky-300 font-medium">
                    {row.opsPerSec.toLocaleString()} ops/s
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-300">{row.p50Us.toFixed(1)}</td>
                  <td className="py-2.5 px-3 text-right text-slate-300">{row.p95Us.toFixed(1)}</td>
                  <td className="py-2.5 px-3 text-right text-amber-300">{row.p99Us.toFixed(1)}</td>
                  <td className="py-2.5 pl-3 pr-5 text-right text-slate-400 whitespace-nowrap">
                    {row.aofEnabled ? `${(row.aofBytes / 1024).toFixed(1)} KB` : '0 B'} · {row.evictions} evict
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 2: Comparative Benchmark Report vs Redis 7.2 */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.08]">
          <h2 className="text-sm font-semibold text-slate-100">
            Comparative Benchmark Report: miniredis.py vs Redis 7.2
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Reference measurements captured over local loopback TCP using identical RESP2 frames via{' '}
            <span className="font-mono text-slate-300">bench_miniredis.py</span>
          </p>
        </div>

        {/* Documented Testbed & Workload Parameters */}
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-white/[0.07] border-b border-white/[0.08] bg-white/[0.015] text-xs">
          <div className="px-5 py-3.5 space-y-1">
            <div className="text-slate-400">Host &amp; Payload</div>
            <div className="font-mono text-slate-200">{COMPARISON_ENVIRONMENT.cpu}</div>
            <div className="font-mono text-slate-400">{COMPARISON_ENVIRONMENT.payload} · {COMPARISON_ENVIRONMENT.requests}</div>
          </div>
          <div className="px-5 py-3.5 space-y-1">
            <div className="text-slate-400">Implementation Under Test</div>
            <div className="font-mono text-sky-300">{COMPARISON_ENVIRONMENT.miniRedisRuntime}</div>
          </div>
          <div className="px-5 py-3.5 space-y-1">
            <div className="text-slate-400">Established Baseline</div>
            <div className="font-mono text-emerald-300">{COMPARISON_ENVIRONMENT.redisRuntime}</div>
          </div>
        </div>

        {/* Comparison Table + Throughput Bars */}
        <div className="overflow-x-auto bg-[#06090f]/55">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/[0.07] text-[11px] font-mono text-slate-400">
                <th className="py-2.5 pl-5 pr-3 font-medium">Workload &amp; Concurrency</th>
                <th className="py-2.5 px-3 font-medium text-right">miniredis.py</th>
                <th className="py-2.5 px-3 font-medium text-right">Redis 7.2</th>
                <th className="py-2.5 px-3 font-medium w-44">Relative Throughput (log-scaled)</th>
                <th className="py-2.5 px-3 font-medium text-right">p99 (ms)</th>
                <th className="py-2.5 px-3 font-medium text-right">Ratio</th>
                <th className="py-2.5 pl-3 pr-5 font-medium">Primary Bottleneck</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] tabular-nums">
              {BENCHMARK_COMPARISON_ROWS.map((row) => {
                // Log-scale bar so both 1.1k and 894k remain legible side-by-side
                const miniPct = Math.max(4, (Math.log10(row.miniRedisOps) / Math.log10(maxComparisonOps)) * 100);
                const redisPct = Math.max(4, (Math.log10(row.redisOps) / Math.log10(maxComparisonOps)) * 100);
                return (
                  <tr key={row.id} className="hover:bg-white/[0.025]">
                    <td className="py-3 pl-5 pr-3 align-top">
                      <div className="font-medium text-slate-100 whitespace-nowrap">{row.workload}</div>
                      <div className="font-mono text-[11px] text-slate-400 mt-0.5">{row.config}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-sky-300 align-top whitespace-nowrap">
                      {row.miniRedisOps.toLocaleString()} ops/s
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-emerald-300 align-top whitespace-nowrap">
                      {row.redisOps.toLocaleString()} ops/s
                    </td>
                    <td className="py-3 px-3 align-top">
                      <div className="space-y-1.5 pt-0.5">
                        <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-sky-400"
                            style={{ width: `${miniPct}%` }}
                          />
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-400"
                            style={{ width: `${redisPct}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono align-top whitespace-nowrap">
                      <div className="text-sky-300">{row.miniRedisP99Ms.toFixed(2)}</div>
                      <div className="text-emerald-300">{row.redisP99Ms.toFixed(2)}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-amber-300 align-top whitespace-nowrap">
                      {row.gapFactor}
                    </td>
                    <td className="py-3 pl-3 pr-5 text-slate-300 align-top max-w-[260px]">
                      {row.bottleneck}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Architectural Root-Cause Findings */}
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-white/[0.07] border-t border-white/[0.08]">
          <div className="p-5 space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-100">
              1. Thread-per-Client vs Single-Threaded epoll
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              At <span className="font-mono text-slate-200">c=1</span>, <span className="font-mono text-slate-200">miniredis.py</span> trails Redis by ~6× due to CPython bytecode dispatch. At <span className="font-mono text-slate-200">c=16..50</span>, OS thread context switches, the Python GIL, and contention on the global <span className="font-mono text-slate-200">threading.Lock</span> widen the gap to 13×–23×, whereas Redis multiplexes all sockets lock-free in one <span className="font-mono text-slate-200">ae</span> event loop.
            </p>
          </div>
          <div className="p-5 space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-100">
              2. Exact OrderedDict LRU vs Approximated Sampling
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              <span className="font-mono text-slate-200">miniredis.py</span> achieves exact O(1) LRU ordering via <span className="font-mono text-slate-200">OrderedDict.move_to_end</span>, at the cost of pointer chasing and ~120 bytes of Python object metadata per entry. Redis avoids maintaining a global doubly linked list by sampling 5 random keys (<span className="font-mono text-slate-200">maxmemory-samples</span>) and evicting the oldest timestamp.
            </p>
          </div>
          <div className="p-5 space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-100">
              3. Storage-Bound Convergence under fsync=always
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              When strict per-write durability is enabled (<span className="font-mono text-slate-200">os.fsync</span> on every mutation), NVMe flush latency (~0.5–0.9 ms) becomes the dominant bottleneck and throughput converges within <span className="font-mono text-slate-200">1.6×</span>. Production Redis mitigates this with <span className="font-mono text-slate-200">appendfsync everysec</span> group commits.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
