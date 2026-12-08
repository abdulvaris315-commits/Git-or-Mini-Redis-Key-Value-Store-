export type EvictionPolicy = 'noeviction' | 'allkeys-lru';

export interface RedisEntry {
  key: string;
  value: string;
  expiresAt: number | null;
  lastAccessAt: number;
  createdAt: number;
}

export interface RespWireFrame {
  id: string;
  timestamp: number;
  clientAddr: string;
  commandText: string;
  requestResp: string;
  requestBytes: number;
  responseResp: string;
  responseBytes: number;
  humanReply: string;
  isError: boolean;
  mutating: boolean;
  evictedKeys: string[];
}

export interface AofFrame {
  id: string;
  seq: number;
  commandArgs: string[];
  commandText: string;
  respPayload: string;
  byteLength: number;
  byteOffset: number;
  timestamp: number;
}

export interface EvictionEvent {
  id: string;
  evictedKey: string;
  evictedValue: string;
  triggeredByCommand: string;
  policy: EvictionPolicy;
  timestamp: number;
}

export interface RewriteStats {
  beforeBytes: number;
  afterBytes: number;
  beforeFrames: number;
  afterFrames: number;
  savedBytes: number;
  savedPercent: number;
  timestamp: number;
}

export interface RedisState {
  store: Record<string, RedisEntry>;
  lruOrder: string[]; // index 0 = LRU (evict first), last index = MRU (most recently touched)
  maxmemory: number; // max keys (0 = unlimited)
  policy: EvictionPolicy;
  wireLog: RespWireFrame[];
  aofLog: AofFrame[];
  evictionEvents: EvictionEvent[];
  lastRewrite: RewriteStats | null;
  totalCommands: number;
}

const utf8 = new TextEncoder();

export function utf8ByteLength(str: string): number {
  return utf8.encode(str).length;
}

export function encodeRespCommand(args: string[]): string {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    out += `$${utf8ByteLength(arg)}\r\n${arg}\r\n`;
  }
  return out;
}

export function encodeSimpleString(msg: string): string {
  return `+${msg}\r\n`;
}

export function encodeError(msg: string): string {
  return `-${msg}\r\n`;
}

export function encodeInteger(n: number): string {
  return `:${n}\r\n`;
}

export function encodeBulkString(val: string | null): string {
  if (val === null) return '$-1\r\n';
  return `$${utf8ByteLength(val)}\r\n${val}\r\n`;
}

export function encodeArray(items: string[]): string {
  let out = `*${items.length}\r\n`;
  for (const item of items) {
    out += encodeBulkString(item);
  }
  return out;
}

export function formatRespVisible(raw: string): string {
  return raw.replace(/\r/g, '\\r').replace(/\n/g, '\\n');
}

export function tokenizeRedisCommand(input: string): string[] {
  const args: string[] = [];
  let curr = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = null;
      else curr += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (curr.length > 0) {
        args.push(curr);
        curr = '';
      }
    } else {
      curr += ch;
    }
  }
  if (curr.length > 0) args.push(curr);
  return args;
}

function globMatch(pattern: string, text: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`).test(text);
}

export function purgeExpiredKeys(state: RedisState, now = Date.now()): RedisState {
  let changed = false;
  const nextStore: Record<string, RedisEntry> = {};
  const nextLru: string[] = [];

  for (const key of state.lruOrder) {
    const entry = state.store[key];
    if (!entry) {
      changed = true;
      continue;
    }
    if (entry.expiresAt !== null && entry.expiresAt <= now) {
      changed = true;
      continue;
    }
    nextStore[key] = entry;
    nextLru.push(key);
  }

  if (!changed) return state;
  return { ...state, store: nextStore, lruOrder: nextLru };
}

function touchLru(lruOrder: string[], key: string): string[] {
  const filtered = lruOrder.filter((k) => k !== key);
  filtered.push(key);
  return filtered;
}

function appendAof(aofLog: AofFrame[], args: string[], timestamp: number): AofFrame[] {
  const respPayload = encodeRespCommand(args);
  const byteLength = utf8ByteLength(respPayload);
  const prev = aofLog[aofLog.length - 1];
  const byteOffset = prev ? prev.byteOffset + prev.byteLength : 0;
  const frame: AofFrame = {
    id: `aof-${timestamp}-${Math.random().toString(36).slice(2, 6)}`,
    seq: aofLog.length + 1,
    commandArgs: args,
    commandText: args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' '),
    respPayload,
    byteLength,
    byteOffset,
    timestamp,
  };
  return [...aofLog, frame];
}

export function executeRedisCommand(
  inputState: RedisState,
  rawCommand: string,
  options?: { clientAddr?: string; recordAof?: boolean; recordWire?: boolean; now?: number }
): { nextState: RedisState; frame: RespWireFrame } {
  const now = options?.now ?? Date.now();
  const clientAddr = options?.clientAddr ?? '127.0.0.1:6379';
  const recordAof = options?.recordAof ?? true;
  const recordWire = options?.recordWire ?? true;

  const cleanState = purgeExpiredKeys(inputState, now);
  const args = tokenizeRedisCommand(rawCommand.trim());
  const commandText = rawCommand.trim();

  if (args.length === 0) {
    const emptyFrame: RespWireFrame = {
      id: `wire-${now}`,
      timestamp: now,
      clientAddr,
      commandText: '',
      requestResp: '*0\r\n',
      requestBytes: 4,
      responseResp: '-ERR empty command\r\n',
      responseBytes: 20,
      humanReply: '(error) ERR empty command',
      isError: true,
      mutating: false,
      evictedKeys: [],
    };
    return { nextState: cleanState, frame: emptyFrame };
  }

  const cmd = args[0].toUpperCase();
  const requestResp = encodeRespCommand(args);
  const requestBytes = utf8ByteLength(requestResp);

  let nextStore = { ...cleanState.store };
  let nextLru = [...cleanState.lruOrder];
  let nextMaxmemory = cleanState.maxmemory;
  let nextPolicy = cleanState.policy;
  let nextAof = cleanState.aofLog;
  let nextEvictions = cleanState.evictionEvents;
  let nextRewrite = cleanState.lastRewrite;

  let responseResp = '';
  let humanReply = '';
  let isError = false;
  let mutating = false;
  const evictedKeys: string[] = [];

  const ensureCapacityForNewKey = (incomingKey: string): boolean => {
    if (nextStore[incomingKey]) return true;
    if (nextMaxmemory <= 0) return true;
    if (nextLru.length < nextMaxmemory) return true;

    if (nextPolicy === 'noeviction') {
      responseResp = encodeError("OOM command not allowed when used memory > 'maxmemory'.");
      humanReply = "(error) OOM command not allowed when used memory > 'maxmemory'.";
      isError = true;
      return false;
    }

    // allkeys-lru: evict oldest keys from front of nextLru
    while (nextLru.length >= nextMaxmemory && nextLru.length > 0) {
      const victimKey = nextLru.shift()!;
      const victim = nextStore[victimKey];
      delete nextStore[victimKey];
      evictedKeys.push(victimKey);
      nextEvictions = [
        {
          id: `evict-${now}-${Math.random().toString(36).slice(2, 6)}`,
          evictedKey: victimKey,
          evictedValue: victim?.value ?? '',
          triggeredByCommand: commandText,
          policy: nextPolicy,
          timestamp: now,
        },
        ...nextEvictions,
      ].slice(0, 40);
    }
    return true;
  };

  switch (cmd) {
    case 'PING': {
      const msg = args[1] ?? 'PONG';
      responseResp = args[1] ? encodeBulkString(msg) : encodeSimpleString('PONG');
      humanReply = args[1] ? `"${msg}"` : 'PONG';
      break;
    }

    case 'SET': {
      if (args.length < 3) {
        responseResp = encodeError("ERR wrong number of arguments for 'set' command");
        humanReply = "(error) ERR wrong number of arguments for 'set' command";
        isError = true;
        break;
      }
      const key = args[1];
      const value = args[2];
      let expiresAt: number | null = null;

      if (args.length >= 5 && args[3].toUpperCase() === 'EX') {
        const secs = Number(args[4]);
        if (!Number.isInteger(secs) || secs <= 0) {
          responseResp = encodeError('ERR invalid expire time in set');
          humanReply = '(error) ERR invalid expire time in set';
          isError = true;
          break;
        }
        expiresAt = now + secs * 1000;
      }

      if (!ensureCapacityForNewKey(key)) break;

      const existing = nextStore[key];
      nextStore[key] = {
        key,
        value,
        expiresAt,
        lastAccessAt: now,
        createdAt: existing?.createdAt ?? now,
      };
      nextLru = touchLru(nextLru, key);
      responseResp = encodeSimpleString('OK');
      humanReply = 'OK';
      mutating = true;
      break;
    }

    case 'GET': {
      if (args.length !== 2) {
        responseResp = encodeError("ERR wrong number of arguments for 'get' command");
        humanReply = "(error) ERR wrong number of arguments for 'get' command";
        isError = true;
        break;
      }
      const key = args[1];
      const entry = nextStore[key];
      if (!entry) {
        responseResp = encodeBulkString(null);
        humanReply = '(nil)';
      } else {
        nextStore[key] = { ...entry, lastAccessAt: now };
        nextLru = touchLru(nextLru, key);
        responseResp = encodeBulkString(entry.value);
        humanReply = `"${entry.value}"`;
      }
      break;
    }

    case 'DEL':
    case 'DELETE': {
      if (args.length < 2) {
        responseResp = encodeError("ERR wrong number of arguments for 'del' command");
        humanReply = "(error) ERR wrong number of arguments for 'del' command";
        isError = true;
        break;
      }
      let removed = 0;
      for (const k of args.slice(1)) {
        if (nextStore[k]) {
          delete nextStore[k];
          nextLru = nextLru.filter((item) => item !== k);
          removed++;
        }
      }
      responseResp = encodeInteger(removed);
      humanReply = `(integer) ${removed}`;
      mutating = removed > 0;
      break;
    }

    case 'SAVE': {
      const keyCount = Object.keys(nextStore).length;
      responseResp = encodeSimpleString('OK');
      humanReply = `OK (snapshot written: ${keyCount} keys)`;
      break;
    }

    case 'EXISTS': {
      if (args.length < 2) {
        responseResp = encodeError("ERR wrong number of arguments for 'exists' command");
        humanReply = "(error) ERR wrong number of arguments for 'exists' command";
        isError = true;
        break;
      }
      let count = 0;
      for (const k of args.slice(1)) {
        if (nextStore[k]) count++;
      }
      responseResp = encodeInteger(count);
      humanReply = `(integer) ${count}`;
      break;
    }

    case 'INCR':
    case 'DECR': {
      if (args.length !== 2) {
        responseResp = encodeError(`ERR wrong number of arguments for '${cmd.toLowerCase()}' command`);
        humanReply = `(error) ERR wrong number of arguments for '${cmd.toLowerCase()}' command`;
        isError = true;
        break;
      }
      const key = args[1];
      const existing = nextStore[key];
      let currentNum = 0;
      if (existing) {
        if (!/^-?\d+$/.test(existing.value)) {
          responseResp = encodeError('ERR value is not an integer or out of range');
          humanReply = '(error) ERR value is not an integer or out of range';
          isError = true;
          break;
        }
        currentNum = parseInt(existing.value, 10);
      } else {
        if (!ensureCapacityForNewKey(key)) break;
      }
      const nextNum = cmd === 'INCR' ? currentNum + 1 : currentNum - 1;
      nextStore[key] = {
        key,
        value: String(nextNum),
        expiresAt: existing?.expiresAt ?? null,
        lastAccessAt: now,
        createdAt: existing?.createdAt ?? now,
      };
      nextLru = touchLru(nextLru, key);
      responseResp = encodeInteger(nextNum);
      humanReply = `(integer) ${nextNum}`;
      mutating = true;
      break;
    }

    case 'EXPIRE': {
      if (args.length !== 3) {
        responseResp = encodeError("ERR wrong number of arguments for 'expire' command");
        humanReply = "(error) ERR wrong number of arguments for 'expire' command";
        isError = true;
        break;
      }
      const key = args[1];
      const secs = Number(args[2]);
      if (!Number.isInteger(secs)) {
        responseResp = encodeError('ERR value is not an integer or out of range');
        humanReply = '(error) ERR value is not an integer or out of range';
        isError = true;
        break;
      }
      const entry = nextStore[key];
      if (!entry) {
        responseResp = encodeInteger(0);
        humanReply = '(integer) 0';
      } else if (secs <= 0) {
        delete nextStore[key];
        nextLru = nextLru.filter((k) => k !== key);
        responseResp = encodeInteger(1);
        humanReply = '(integer) 1';
        mutating = true;
      } else {
        nextStore[key] = { ...entry, expiresAt: now + secs * 1000, lastAccessAt: now };
        nextLru = touchLru(nextLru, key);
        responseResp = encodeInteger(1);
        humanReply = '(integer) 1';
        mutating = true;
      }
      break;
    }

    case 'TTL': {
      if (args.length !== 2) {
        responseResp = encodeError("ERR wrong number of arguments for 'ttl' command");
        humanReply = "(error) ERR wrong number of arguments for 'ttl' command";
        isError = true;
        break;
      }
      const key = args[1];
      const entry = nextStore[key];
      let ttl = -2;
      if (entry) {
        ttl = entry.expiresAt === null ? -1 : Math.max(0, Math.ceil((entry.expiresAt - now) / 1000));
      }
      responseResp = encodeInteger(ttl);
      humanReply = `(integer) ${ttl}`;
      break;
    }

    case 'KEYS': {
      const pattern = args[1] ?? '*';
      const matched = Object.keys(nextStore).filter((k) => globMatch(pattern, k)).sort();
      responseResp = encodeArray(matched);
      humanReply =
        matched.length === 0
          ? '(empty array)'
          : matched.map((k, idx) => `${idx + 1}) "${k}"`).join('\n');
      break;
    }

    case 'DBSIZE': {
      const size = Object.keys(nextStore).length;
      responseResp = encodeInteger(size);
      humanReply = `(integer) ${size}`;
      break;
    }

    case 'FLUSHALL': {
      nextStore = {};
      nextLru = [];
      responseResp = encodeSimpleString('OK');
      humanReply = 'OK';
      mutating = true;
      break;
    }

    case 'CONFIG': {
      const sub = (args[1] ?? '').toUpperCase();
      const param = (args[2] ?? '').toLowerCase();
      if (sub === 'GET' && param) {
        if (param === 'maxmemory') {
          responseResp = encodeArray(['maxmemory', String(nextMaxmemory)]);
          humanReply = `1) "maxmemory"\n2) "${nextMaxmemory}"`;
        } else if (param === 'maxmemory-policy') {
          responseResp = encodeArray(['maxmemory-policy', nextPolicy]);
          humanReply = `1) "maxmemory-policy"\n2) "${nextPolicy}"`;
        } else {
          responseResp = encodeArray([]);
          humanReply = '(empty array)';
        }
      } else if (sub === 'SET' && args.length >= 4) {
        if (param === 'maxmemory') {
          const cap = Number(args[3]);
          if (!Number.isInteger(cap) || cap < 0) {
            responseResp = encodeError('ERR Invalid argument for CONFIG SET maxmemory');
            humanReply = '(error) ERR Invalid argument for CONFIG SET maxmemory';
            isError = true;
          } else {
            nextMaxmemory = cap;
            if (nextMaxmemory > 0 && nextPolicy === 'allkeys-lru') {
              while (nextLru.length > nextMaxmemory) {
                const victimKey = nextLru.shift()!;
                const victim = nextStore[victimKey];
                delete nextStore[victimKey];
                evictedKeys.push(victimKey);
                nextEvictions = [
                  {
                    id: `evict-${now}-${Math.random().toString(36).slice(2, 6)}`,
                    evictedKey: victimKey,
                    evictedValue: victim?.value ?? '',
                    triggeredByCommand: commandText,
                    policy: nextPolicy,
                    timestamp: now,
                  },
                  ...nextEvictions,
                ].slice(0, 40);
              }
            }
            responseResp = encodeSimpleString('OK');
            humanReply = 'OK';
          }
        } else if (param === 'maxmemory-policy') {
          const val = args[3].toLowerCase();
          if (val !== 'noeviction' && val !== 'allkeys-lru') {
            responseResp = encodeError("ERR policy must be 'noeviction' or 'allkeys-lru'");
            humanReply = "(error) ERR policy must be 'noeviction' or 'allkeys-lru'";
            isError = true;
          } else {
            nextPolicy = val;
            responseResp = encodeSimpleString('OK');
            humanReply = 'OK';
          }
        } else {
          responseResp = encodeError(`ERR Unsupported CONFIG parameter: ${param}`);
          humanReply = `(error) ERR Unsupported CONFIG parameter: ${param}`;
          isError = true;
        }
      } else {
        responseResp = encodeError("ERR usage: CONFIG GET|SET <maxmemory|maxmemory-policy> [value]");
        humanReply = '(error) ERR usage: CONFIG GET|SET <maxmemory|maxmemory-policy> [value]';
        isError = true;
      }
      break;
    }

    case 'BGREWRITEAOF': {
      const beforeBytes = nextAof.reduce((sum, f) => sum + f.byteLength, 0);
      const beforeFrames = nextAof.length;
      let compacted: AofFrame[] = [];
      for (const key of nextLru) {
        const entry = nextStore[key];
        if (!entry) continue;
        compacted = appendAof(compacted, ['SET', key, entry.value], now);
        if (entry.expiresAt !== null) {
          const remaining = Math.max(1, Math.ceil((entry.expiresAt - now) / 1000));
          compacted = appendAof(compacted, ['EXPIRE', key, String(remaining)], now);
        }
      }
      const afterBytes = compacted.reduce((sum, f) => sum + f.byteLength, 0);
      const savedBytes = Math.max(0, beforeBytes - afterBytes);
      const savedPercent = beforeBytes > 0 ? Math.round((savedBytes / beforeBytes) * 1000) / 10 : 0;

      nextAof = compacted;
      nextRewrite = {
        beforeBytes,
        afterBytes,
        beforeFrames,
        afterFrames: compacted.length,
        savedBytes,
        savedPercent,
        timestamp: now,
      };
      responseResp = encodeSimpleString('Background append only file rewriting completed');
      humanReply = `Background append only file rewriting completed (${beforeBytes}B -> ${afterBytes}B, saved ${savedPercent}%)`;
      break;
    }

    default: {
      responseResp = encodeError(`ERR unknown command '${args[0]}'`);
      humanReply = `(error) ERR unknown command '${args[0]}'`;
      isError = true;
    }
  }

  if (mutating && !isError && recordAof) {
    nextAof = appendAof(nextAof, args, now);
  }

  const frame: RespWireFrame = {
    id: `wire-${now}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: now,
    clientAddr,
    commandText,
    requestResp,
    requestBytes,
    responseResp,
    responseBytes: utf8ByteLength(responseResp),
    humanReply,
    isError,
    mutating,
    evictedKeys,
  };

  const nextState: RedisState = {
    store: nextStore,
    lruOrder: nextLru,
    maxmemory: nextMaxmemory,
    policy: nextPolicy,
    wireLog: recordWire ? [...cleanState.wireLog, frame].slice(-80) : cleanState.wireLog,
    aofLog: nextAof,
    evictionEvents: nextEvictions,
    lastRewrite: nextRewrite,
    totalCommands: cleanState.totalCommands + 1,
  };

  return { nextState, frame };
}

export function createEmptyRedisState(): RedisState {
  return {
    store: {},
    lruOrder: [],
    maxmemory: 5,
    policy: 'allkeys-lru',
    wireLog: [],
    aofLog: [],
    evictionEvents: [],
    lastRewrite: null,
    totalCommands: 0,
  };
}

export function createSeededRedisState(): RedisState {
  const now = Date.now();
  let state = createEmptyRedisState();

  const seedCommands = [
    'SET session:u101 "alice@corp"',
    'SET page:views 10',
    'INCR page:views',
    'INCR page:views',
    'SET cache:temp "stale_payload"',
    'DEL cache:temp',
    'SET rate:api:ip1 4 EX 180',
    'SET config:theme "obsidian"',
    'GET session:u101',
  ];

  seedCommands.forEach((cmd, idx) => {
    const res = executeRedisCommand(state, cmd, {
      clientAddr: idx % 2 === 0 ? '127.0.0.1:54210' : '127.0.0.1:54214',
      now: now - (seedCommands.length - idx) * 1200,
    });
    state = res.nextState;
  });

  return state;
}
