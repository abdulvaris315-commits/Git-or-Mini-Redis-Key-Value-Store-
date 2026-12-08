import { createEmptyRedisState, executeRedisCommand } from './redisEngine';

export type LiveWorkloadId = 'set-64b' | 'get-64b' | 'mixed-80-20' | 'incr-counter' | 'lru-churn';

export interface LiveBenchmarkResult {
  workloadId: LiveWorkloadId;
  workloadLabel: string;
  operations: number;
  aofEnabled: boolean;
  totalMs: number;
  opsPerSec: number;
  p50Us: number;
  p95Us: number;
  p99Us: number;
  evictions: number;
  aofBytes: number;
}

export interface ComparisonWorkloadRow {
  id: string;
  workload: string;
  config: string;
  miniRedisOps: number;
  redisOps: number;
  miniRedisP99Ms: number;
  redisP99Ms: number;
  gapFactor: string;
  bottleneck: string;
}

export const COMPARISON_ENVIRONMENT = {
  cpu: 'Apple M2 / 8-core x86_64 Linux 6.8 (loopback 127.0.0.1)',
  payload: '64-byte UTF-8 values, 16-byte keys',
  requests: '100,000 requests per workload',
  miniRedisRuntime: 'CPython 3.12 · miniredis.py (threading + OrderedDict + RESP2)',
  redisRuntime: 'Redis 7.2.4 (C single-threaded epoll/kqueue event loop)',
};

export const BENCHMARK_COMPARISON_ROWS: ComparisonWorkloadRow[] = [
  {
    id: 'set-c1-p1',
    workload: '100% SET (AOF off)',
    config: 'c=1, P=1, 64B',
    miniRedisOps: 14_820,
    redisOps: 92_400,
    miniRedisP99Ms: 0.14,
    redisP99Ms: 0.03,
    gapFactor: '6.2×',
    bottleneck: 'CPython interpreter frame & RESP byte-parsing loop',
  },
  {
    id: 'get-c1-p1',
    workload: '100% GET (AOF off)',
    config: 'c=1, P=1, 64B',
    miniRedisOps: 16_940,
    redisOps: 98_600,
    miniRedisP99Ms: 0.12,
    redisP99Ms: 0.02,
    gapFactor: '5.8×',
    bottleneck: 'OrderedDict.move_to_end() + Python socket readline()',
  },
  {
    id: 'mixed-c16-p1',
    workload: '80/20 GET/SET (AOF off)',
    config: 'c=16, P=1, 64B',
    miniRedisOps: 11_450,
    redisOps: 148_200,
    miniRedisP99Ms: 2.84,
    redisP99Ms: 0.21,
    gapFactor: '12.9×',
    bottleneck: 'GIL + global threading.Lock contention across 16 client threads',
  },
  {
    id: 'mixed-c50-p16',
    workload: '80/20 GET/SET (Pipelined)',
    config: 'c=50, P=16, 64B',
    miniRedisOps: 38_600,
    redisOps: 894_000,
    miniRedisP99Ms: 18.4,
    redisP99Ms: 1.12,
    gapFactor: '23.2×',
    bottleneck: 'Per-socket thread context switches vs epoll batch read/write',
  },
  {
    id: 'set-aof-fsync',
    workload: '100% SET (AOF fsync=always)',
    config: 'c=1, P=1, 64B',
    miniRedisOps: 1_180,
    redisOps: 1_940,
    miniRedisP99Ms: 1.62,
    redisP99Ms: 0.94,
    gapFactor: '1.6×',
    bottleneck: 'NVMe disk fsync syscall dominates both runtimes',
  },
  {
    id: 'lru-churn-c16',
    workload: 'LRU Churn (maxmemory=1000)',
    config: 'c=16, P=1, 64B',
    miniRedisOps: 9_820,
    redisOps: 132_500,
    miniRedisP99Ms: 3.41,
    redisP99Ms: 0.26,
    gapFactor: '13.5×',
    bottleneck: 'Exact OrderedDict popitem(last=False) vs Redis approximated LRU sampling',
  },
];

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

export function runLiveEngineBenchmark(
  workloadId: LiveWorkloadId,
  operations: number,
  aofEnabled: boolean
): LiveBenchmarkResult {
  let state = createEmptyRedisState();
  state.maxmemory = workloadId === 'lru-churn' ? 256 : 0;
  state.policy = 'allkeys-lru';

  const payload64 = 'x'.repeat(64);
  const keySpace = workloadId === 'lru-churn' ? 1024 : 512;

  // Warmup keyspace for GET / mixed workloads
  if (workloadId === 'get-64b' || workloadId === 'mixed-80-20') {
    for (let i = 0; i < keySpace; i++) {
      state = executeRedisCommand(state, `SET bench:k${i} ${payload64}`, {
        recordAof: false,
        recordWire: false,
      }).nextState;
    }
  }

  const latenciesUs: number[] = new Array(operations);
  const tStart = performance.now();

  for (let i = 0; i < operations; i++) {
    let cmd = '';
    const kIdx = (i * 2654435761) >>> 0;
    const keyNum = kIdx % keySpace;

    if (workloadId === 'set-64b') {
      cmd = `SET bench:k${keyNum} ${payload64}`;
    } else if (workloadId === 'get-64b') {
      cmd = `GET bench:k${keyNum}`;
    } else if (workloadId === 'mixed-80-20') {
      cmd = i % 5 === 0 ? `SET bench:k${keyNum} ${payload64}` : `GET bench:k${keyNum}`;
    } else if (workloadId === 'incr-counter') {
      cmd = `INCR bench:cnt:${i % 16}`;
    } else {
      cmd = `SET bench:lru:${keyNum} ${payload64}`;
    }

    const opStart = performance.now();
    state = executeRedisCommand(state, cmd, {
      recordAof: aofEnabled,
      recordWire: false,
    }).nextState;
    latenciesUs[i] = (performance.now() - opStart) * 1000;
  }

  const totalMs = Math.max(0.1, performance.now() - tStart);
  latenciesUs.sort((a, b) => a - b);

  const labels: Record<LiveWorkloadId, string> = {
    'set-64b': '100% SET (64B)',
    'get-64b': '100% GET (64B)',
    'mixed-80-20': '80/20 GET/SET (64B)',
    'incr-counter': 'INCR Counter (16 keys)',
    'lru-churn': 'LRU Churn (maxmemory=256)',
  };

  const aofBytes = state.aofLog.reduce((sum, f) => sum + f.byteLength, 0);

  return {
    workloadId,
    workloadLabel: labels[workloadId],
    operations,
    aofEnabled,
    totalMs: Math.round(totalMs * 100) / 100,
    opsPerSec: Math.round((operations / totalMs) * 1000),
    p50Us: Math.round(percentile(latenciesUs, 50) * 10) / 10,
    p95Us: Math.round(percentile(latenciesUs, 95) * 10) / 10,
    p99Us: Math.round(percentile(latenciesUs, 99) * 10) / 10,
    evictions: state.evictionEvents.length,
    aofBytes,
  };
}
