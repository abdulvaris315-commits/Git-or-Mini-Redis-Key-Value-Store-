import {
  createEmptyRedisState,
  executeRedisCommand,
  encodeRespCommand,
  formatRespVisible,
  purgeExpiredKeys,
  RedisState,
} from './redisEngine';

export type TestCategory = 'protocol' | 'ttl-concurrency' | 'persistence-lru';

export interface RedisTestResult {
  id: string;
  name: string;
  category: TestCategory;
  passed: boolean;
  durationMs: number;
  commandSummary: string;
  expected: string;
  actual: string;
}

interface TestCaseDef {
  id: string;
  name: string;
  category: TestCategory;
  run: () => { commandSummary: string; expected: string; actual: string; passed: boolean };
}

function runSequence(
  initial: RedisState,
  commands: Array<{ cmd: string; now?: number; clientAddr?: string }>
) {
  let state = initial;
  let lastFrame = executeRedisCommand(state, 'PING').frame;
  for (const step of commands) {
    const res = executeRedisCommand(state, step.cmd, {
      now: step.now,
      clientAddr: step.clientAddr,
    });
    state = res.nextState;
    lastFrame = res.frame;
  }
  return { state, lastFrame };
}

const TEST_CASES: TestCaseDef[] = [
  {
    id: 'resp-array-encoding',
    name: 'RESP2 command array byte-length framing',
    category: 'protocol',
    run: () => {
      const encoded = encodeRespCommand(['SET', 'k', 'hello']);
      const expected = '*3\\r\\n$3\\r\\nSET\\r\\n$1\\r\\nk\\r\\n$5\\r\\nhello\\r\\n';
      const actual = formatRespVisible(encoded);
      return {
        commandSummary: 'encodeRespCommand(["SET", "k", "hello"])',
        expected,
        actual,
        passed: actual === expected,
      };
    },
  },
  {
    id: 'ping-simple-and-bulk',
    name: 'PING returns +PONG and echoes bulk argument',
    category: 'protocol',
    run: () => {
      const s0 = createEmptyRedisState();
      const r1 = executeRedisCommand(s0, 'PING');
      const r2 = executeRedisCommand(r1.nextState, 'PING "hello"');
      const actual = `${formatRespVisible(r1.frame.responseResp)} | ${formatRespVisible(r2.frame.responseResp)}`;
      const expected = '+PONG\\r\\n | $5\\r\\nhello\\r\\n';
      return {
        commandSummary: 'PING ; PING "hello"',
        expected,
        actual,
        passed: actual === expected,
      };
    },
  },
  {
    id: 'set-get-roundtrip',
    name: 'SET stores value and GET returns exact bulk string',
    category: 'protocol',
    run: () => {
      const { lastFrame } = runSequence(createEmptyRedisState(), [
        { cmd: 'SET user:1 "ada_lovelace"' },
        { cmd: 'GET user:1' },
      ]);
      const actual = formatRespVisible(lastFrame.responseResp);
      const expected = '$12\\r\\nada_lovelace\\r\\n';
      return {
        commandSummary: 'SET user:1 "ada_lovelace" ; GET user:1',
        expected,
        actual,
        passed: actual === expected,
      };
    },
  },
  {
    id: 'get-missing-null-bulk',
    name: 'GET missing key returns RESP null bulk string ($-1)',
    category: 'protocol',
    run: () => {
      const res = executeRedisCommand(createEmptyRedisState(), 'GET nonexistent');
      const actual = formatRespVisible(res.frame.responseResp);
      const expected = '$-1\\r\\n';
      return {
        commandSummary: 'GET nonexistent',
        expected,
        actual,
        passed: actual === expected,
      };
    },
  },
  {
    id: 'exists-and-delete',
    name: 'EXISTS and DEL/DELETE update key presence accurately',
    category: 'protocol',
    run: () => {
      const s0 = createEmptyRedisState();
      const s1 = executeRedisCommand(s0, 'SET a 1').nextState;
      const s2 = executeRedisCommand(s1, 'SET b 2').nextState;
      const ex1 = executeRedisCommand(s2, 'EXISTS a b c');
      const del1 = executeRedisCommand(ex1.nextState, 'DELETE a');
      const ex2 = executeRedisCommand(del1.nextState, 'EXISTS a');
      const actual = `EXISTS=${ex1.frame.responseResp.trim()} DEL=${del1.frame.responseResp.trim()} AFTER=${ex2.frame.responseResp.trim()}`;
      const expected = 'EXISTS=:2 DEL=:1 AFTER=:0';
      return {
        commandSummary: 'SET a 1 ; SET b 2 ; EXISTS a b c ; DELETE a ; EXISTS a',
        expected,
        actual,
        passed: actual === expected,
      };
    },
  },
  {
    id: 'incr-decr-type-safety',
    name: 'INCR/DECR atomic integer math and non-integer error',
    category: 'protocol',
    run: () => {
      const s0 = createEmptyRedisState();
      const r1 = executeRedisCommand(s0, 'INCR counter');
      const r2 = executeRedisCommand(r1.nextState, 'INCR counter');
      const r3 = executeRedisCommand(r2.nextState, 'DECR counter');
      const r4 = executeRedisCommand(r3.nextState, 'SET bad "abc"');
      const r5 = executeRedisCommand(r4.nextState, 'INCR bad');
      const actual = `${r1.frame.responseResp.trim()},${r2.frame.responseResp.trim()},${r3.frame.responseResp.trim()} err=${r5.frame.isError}`;
      const expected = ':1,:2,:1 err=true';
      return {
        commandSummary: 'INCR counter x2 ; DECR counter ; SET bad abc ; INCR bad',
        expected,
        actual,
        passed: actual === expected,
      };
    },
  },
  {
    id: 'ttl-set-ex-expiration',
    name: 'SET EX sets TTL and expires key after deadline',
    category: 'ttl-concurrency',
    run: () => {
      const t0 = 1_700_000_000_000;
      const s0 = createEmptyRedisState();
      const rSet = executeRedisCommand(s0, 'SET token "xyz" EX 10', { now: t0 });
      const rTtlMid = executeRedisCommand(rSet.nextState, 'TTL token', { now: t0 + 4000 });
      const rGetAfter = executeRedisCommand(rTtlMid.nextState, 'GET token', { now: t0 + 11000 });
      const rTtlAfter = executeRedisCommand(rGetAfter.nextState, 'TTL token', { now: t0 + 11000 });
      const actual = `mid=${rTtlMid.frame.responseResp.trim()} afterGet=${formatRespVisible(rGetAfter.frame.responseResp)} afterTtl=${rTtlAfter.frame.responseResp.trim()}`;
      const expected = 'mid=:6 afterGet=$-1\\r\\n afterTtl=:-2';
      return {
        commandSummary: 'SET token xyz EX 10 ; TTL (+4s) ; GET (+11s) ; TTL (+11s)',
        expected,
        actual,
        passed: actual === expected,
      };
    },
  },
  {
    id: 'active-expiry-purge',
    name: 'Active periodic purge removes stale TTL keys from store',
    category: 'ttl-concurrency',
    run: () => {
      const t0 = 1_700_000_000_000;
      let st = createEmptyRedisState();
      st = executeRedisCommand(st, 'SET ephemeral 1 EX 5', { now: t0 }).nextState;
      st = executeRedisCommand(st, 'SET permanent 2', { now: t0 }).nextState;
      const purged = purgeExpiredKeys(st, t0 + 6000);
      const actual = `keys=[${Object.keys(purged.store).sort().join(',')}]`;
      const expected = 'keys=[permanent]';
      return {
        commandSummary: 'SET ephemeral 1 EX 5 ; SET permanent 2 ; purgeExpiredKeys(+6s)',
        expected,
        actual,
        passed: actual === expected,
      };
    },
  },
  {
    id: 'multi-client-interleaved-incr',
    name: 'Serialized multi-client INCR preserves all 24 updates',
    category: 'ttl-concurrency',
    run: () => {
      let st = createEmptyRedisState();
      const clients = ['127.0.0.1:50001', '127.0.0.1:50002', '127.0.0.1:50003', '127.0.0.1:50004'];
      for (let i = 0; i < 24; i++) {
        st = executeRedisCommand(st, 'INCR hits', { clientAddr: clients[i % clients.length] }).nextState;
      }
      const res = executeRedisCommand(st, 'GET hits');
      const actual = res.frame.humanReply;
      const expected = '"24"';
      return {
        commandSummary: '4 TCP clients × 6 interleaved INCR hits -> GET hits',
        expected,
        actual,
        passed: actual === expected,
      };
    },
  },
  {
    id: 'aof-crash-recovery-replay',
    name: 'Crash wipe + appendonly.aof replay restores exact keyspace',
    category: 'persistence-lru',
    run: () => {
      let st = createEmptyRedisState();
      st = executeRedisCommand(st, 'SET k1 "v1"').nextState;
      st = executeRedisCommand(st, 'SET k2 "10"').nextState;
      st = executeRedisCommand(st, 'INCR k2').nextState;
      st = executeRedisCommand(st, 'SET temp "drop"').nextState;
      st = executeRedisCommand(st, 'DEL temp').nextState;

      const diskAof = st.aofLog;
      let recovered: RedisState = { ...createEmptyRedisState(), aofLog: diskAof };
      for (const frame of diskAof) {
        recovered = executeRedisCommand(recovered, frame.commandText, {
          recordAof: false,
          recordWire: false,
        }).nextState;
      }
      const actual = `k1=${recovered.store.k1?.value} k2=${recovered.store.k2?.value} temp=${recovered.store.temp ?? 'nil'}`;
      const expected = 'k1=v1 k2=11 temp=nil';
      return {
        commandSummary: '5 mutating cmds -> wipe RAM -> replay appendonly.aof',
        expected,
        actual,
        passed: actual === expected,
      };
    },
  },
  {
    id: 'bgrewriteaof-compaction',
    name: 'BGREWRITEAOF compacts overwritten and deleted frames',
    category: 'persistence-lru',
    run: () => {
      let st = createEmptyRedisState();
      for (let i = 0; i < 8; i++) {
        st = executeRedisCommand(st, 'INCR visits').nextState;
      }
      st = executeRedisCommand(st, 'SET dead "x"').nextState;
      st = executeRedisCommand(st, 'DEL dead').nextState;
      const beforeFrames = st.aofLog.length;
      st = executeRedisCommand(st, 'BGREWRITEAOF').nextState;
      const afterFrames = st.aofLog.length;
      const actual = `frames ${beforeFrames} -> ${afterFrames} (${st.aofLog[0]?.commandText ?? ''})`;
      const expected = 'frames 10 -> 1 (SET visits 8)';
      return {
        commandSummary: '8x INCR visits + SET/DEL dead -> BGREWRITEAOF',
        expected,
        actual,
        passed: beforeFrames === 10 && afterFrames === 1 && st.aofLog[0]?.commandText === 'SET visits 8',
      };
    },
  },
  {
    id: 'lru-eviction-order',
    name: 'allkeys-lru evicts least-recently-used key after GET promotion',
    category: 'persistence-lru',
    run: () => {
      let st = createEmptyRedisState();
      st = executeRedisCommand(st, 'CONFIG SET maxmemory 3').nextState;
      st = executeRedisCommand(st, 'CONFIG SET maxmemory-policy allkeys-lru').nextState;
      st = executeRedisCommand(st, 'SET k1 1').nextState;
      st = executeRedisCommand(st, 'SET k2 2').nextState;
      st = executeRedisCommand(st, 'SET k3 3').nextState;
      // Touch k1 so k2 becomes the LRU victim
      st = executeRedisCommand(st, 'GET k1').nextState;
      const insertK4 = executeRedisCommand(st, 'SET k4 4');
      st = insertK4.nextState;
      const actual = `evicted=[${insertK4.frame.evictedKeys.join(',')}] present=[${Object.keys(st.store).sort().join(',')}]`;
      const expected = 'evicted=[k2] present=[k1,k3,k4]';
      return {
        commandSummary: 'maxmemory=3 ; SET k1,k2,k3 ; GET k1 ; SET k4 -> evict k2',
        expected,
        actual,
        passed: actual === expected,
      };
    },
  },
  {
    id: 'noeviction-oom-error',
    name: 'noeviction rejects new writes with exact -OOM RESP error',
    category: 'persistence-lru',
    run: () => {
      let st = createEmptyRedisState();
      st = executeRedisCommand(st, 'CONFIG SET maxmemory 2').nextState;
      st = executeRedisCommand(st, 'CONFIG SET maxmemory-policy noeviction').nextState;
      st = executeRedisCommand(st, 'SET k1 1').nextState;
      st = executeRedisCommand(st, 'SET k2 2').nextState;
      const aofBefore = st.aofLog.length;
      const res = executeRedisCommand(st, 'SET k3 3');
      const actual = `prefix=${res.frame.responseResp.slice(0, 4)} keys=${Object.keys(res.nextState.store).length} aofUnchanged=${res.nextState.aofLog.length === aofBefore}`;
      const expected = 'prefix=-OOM keys=2 aofUnchanged=true';
      return {
        commandSummary: 'maxmemory=2 noeviction ; SET k1,k2 ; SET k3 -> -OOM',
        expected,
        actual,
        passed: actual === expected,
      };
    },
  },
];

export function runAutomatedRedisTests(): RedisTestResult[] {
  return TEST_CASES.map((tc) => {
    const start = performance.now();
    const out = tc.run();
    const durationMs = Math.max(0.01, Math.round((performance.now() - start) * 100) / 100);
    return {
      id: tc.id,
      name: tc.name,
      category: tc.category,
      passed: out.passed,
      durationMs,
      commandSummary: out.commandSummary,
      expected: out.expected,
      actual: out.actual,
    };
  });
}
