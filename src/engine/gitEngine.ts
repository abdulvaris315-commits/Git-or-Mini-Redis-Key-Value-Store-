import { deflate, inflate } from 'pako';

export type GitObjectType = 'blob' | 'tree' | 'commit';

export interface GitTreeEntry {
  mode: string;
  type: 'blob' | 'tree';
  name: string;
  hash: string;
}

export interface GitCommitMeta {
  tree: string;
  parents: string[];
  author: string;
  committer: string;
  message: string;
}

export interface GitObject {
  hash: string;
  type: GitObjectType;
  size: number;
  header: string;
  rawBytes: Uint8Array;
  compressedBytes: Uint8Array;
  payloadBytes: Uint8Array;
  storagePath: string;
  createdAt: number;
  treeEntries?: GitTreeEntry[];
  commitMeta?: GitCommitMeta;
}

export interface GitTerminalEntry {
  id: string;
  command: string;
  stdout: string;
  stderr?: string;
  timestamp: number;
}

export interface GitState {
  initialized: boolean;
  headRef: string;
  headCommit: string | null;
  files: Record<string, string>;
  objects: Record<string, GitObject>;
  terminal: GitTerminalEntry[];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: false });

function rotl(value: number, bits: number): number {
  return ((value << bits) | (value >>> (32 - bits))) >>> 0;
}

export function sha1Bytes(input: Uint8Array): Uint8Array {
  const len = input.length;
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len << 3) >>> 0;

  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const msg = new Uint8Array(paddedLen);
  msg.set(input);
  msg[len] = 0x80;

  const view = new DataView(msg.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Uint32Array(80);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i++) {
      w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f = 0;
      let k = 0;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }

      const temp = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function formatHexDump(bytes: Uint8Array, bytesPerLine = 16): string {
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += bytesPerLine) {
    const slice = bytes.slice(i, i + bytesPerLine);
    const offset = i.toString(16).padStart(4, '0');
    const hexParts: string[] = [];
    let ascii = '';
    for (let j = 0; j < bytesPerLine; j++) {
      if (j < slice.length) {
        const b = slice[j];
        hexParts.push(b.toString(16).padStart(2, '0'));
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
      } else {
        hexParts.push('  ');
      }
    }
    lines.push(`${offset}  ${hexParts.slice(0, 8).join(' ')}  ${hexParts.slice(8).join(' ')}  |${ascii}|`);
  }
  return lines.join('\n');
}

export function formatRawEscaped(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0) out += '\\x00';
    else if (b === 10) out += '\\n\n';
    else if (b === 13) out += '\\r';
    else if (b === 9) out += '\\t';
    else if (b >= 32 && b <= 126) out += String.fromCharCode(b);
    else out += `\\x${b.toString(16).padStart(2, '0')}`;
  }
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function parseTreePayload(payload: Uint8Array): GitTreeEntry[] {
  const entries: GitTreeEntry[] = [];
  let i = 0;
  while (i < payload.length) {
    let spaceIdx = i;
    while (spaceIdx < payload.length && payload[spaceIdx] !== 0x20) spaceIdx++;
    const mode = decoder.decode(payload.slice(i, spaceIdx));

    let nulIdx = spaceIdx + 1;
    while (nulIdx < payload.length && payload[nulIdx] !== 0x00) nulIdx++;
    const name = decoder.decode(payload.slice(spaceIdx + 1, nulIdx));

    const shaBytes = payload.slice(nulIdx + 1, nulIdx + 21);
    const hash = bytesToHex(shaBytes);
    const type: 'blob' | 'tree' = mode === '40000' || mode === '040000' ? 'tree' : 'blob';
    entries.push({ mode: mode.padStart(6, '0'), type, name, hash });
    i = nulIdx + 21;
  }
  return entries;
}

function parseCommitPayload(payload: Uint8Array): GitCommitMeta {
  const text = decoder.decode(payload);
  const splitIdx = text.indexOf('\n\n');
  const headerPart = splitIdx >= 0 ? text.slice(0, splitIdx) : text;
  const message = (splitIdx >= 0 ? text.slice(splitIdx + 2) : '').trim();

  let tree = '';
  const parents: string[] = [];
  let author = '';
  let committer = '';

  for (const line of headerPart.split('\n')) {
    if (line.startsWith('tree ')) tree = line.slice(5).trim();
    else if (line.startsWith('parent ')) parents.push(line.slice(7).trim());
    else if (line.startsWith('author ')) author = line.slice(7).trim();
    else if (line.startsWith('committer ')) committer = line.slice(10).trim();
  }

  return { tree, parents, author, committer, message };
}

export function buildGitObject(type: GitObjectType, payloadBytes: Uint8Array, createdAt = Date.now()): GitObject {
  const headerText = `${type} ${payloadBytes.length}\0`;
  const headerBytes = encoder.encode(headerText);
  const rawBytes = concatBytes([headerBytes, payloadBytes]);
  const hash = bytesToHex(sha1Bytes(rawBytes));
  const compressedBytes = deflate(rawBytes);
  const storagePath = `.git/objects/${hash.slice(0, 2)}/${hash.slice(2)}`;

  const obj: GitObject = {
    hash,
    type,
    size: payloadBytes.length,
    header: `${type} ${payloadBytes.length}\\0`,
    rawBytes,
    compressedBytes,
    payloadBytes,
    storagePath,
    createdAt,
  };

  if (type === 'tree') {
    obj.treeEntries = parseTreePayload(payloadBytes);
  } else if (type === 'commit') {
    obj.commitMeta = parseCommitPayload(payloadBytes);
  }

  return obj;
}

export function formatCatFilePretty(obj: GitObject): string {
  const inflated = inflate(obj.compressedBytes);
  const nulPos = inflated.indexOf(0);
  const payload = inflated.slice(nulPos + 1);

  if (obj.type === 'blob') {
    return decoder.decode(payload);
  }
  if (obj.type === 'tree') {
    const entries = parseTreePayload(payload);
    return entries.map((e) => `${e.mode} ${e.type} ${e.hash}\t${e.name}`).join('\n');
  }
  return decoder.decode(payload).trimEnd();
}

function resolveHashPrefix(objects: Record<string, GitObject>, prefix: string): { obj?: GitObject; error?: string } {
  const normalized = prefix.toLowerCase();
  if (normalized.length < 4) {
    return { error: `fatal: short object ID '${prefix}' is too short (minimum 4 hex chars)` };
  }
  if (objects[normalized]) return { obj: objects[normalized] };
  const matches = Object.keys(objects).filter((h) => h.startsWith(normalized));
  if (matches.length === 1) return { obj: objects[matches[0]] };
  if (matches.length > 1) return { error: `fatal: short SHA1 '${prefix}' is ambiguous (${matches.length} matches)` };
  return { error: `fatal: Not a valid object name ${prefix}` };
}

interface TreeNodeBuilder {
  files: Map<string, string>;
  dirs: Map<string, TreeNodeBuilder>;
}

function writeTreeRecursive(
  node: TreeNodeBuilder,
  objects: Record<string, GitObject>,
  now: number
): string {
  const entries: Array<{ sortKey: string; mode: string; name: string; hash: string }> = [];

  for (const [name, content] of node.files.entries()) {
    const blob = buildGitObject('blob', encoder.encode(content), now);
    if (!objects[blob.hash]) objects[blob.hash] = blob;
    entries.push({ sortKey: name, mode: '100644', name, hash: blob.hash });
  }

  for (const [dirName, childNode] of node.dirs.entries()) {
    const subHash = writeTreeRecursive(childNode, objects, now);
    entries.push({ sortKey: `${dirName}/`, mode: '40000', name: dirName, hash: subHash });
  }

  entries.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));

  const chunks: Uint8Array[] = [];
  for (const entry of entries) {
    chunks.push(encoder.encode(`${entry.mode} ${entry.name}\0`));
    chunks.push(hexToBytes(entry.hash));
  }

  const treeObj = buildGitObject('tree', concatBytes(chunks), now);
  if (!objects[treeObj.hash]) objects[treeObj.hash] = treeObj;
  return treeObj.hash;
}

export function buildTreeFromFiles(
  files: Record<string, string>,
  objects: Record<string, GitObject>,
  now = Date.now()
): { treeHash: string; updatedObjects: Record<string, GitObject> } {
  const nextObjects = { ...objects };
  const root: TreeNodeBuilder = { files: new Map(), dirs: new Map() };

  for (const [rawPath, content] of Object.entries(files)) {
    const cleanPath = rawPath.replace(/^\/+/, '').trim();
    if (!cleanPath) continue;
    const segments = cleanPath.split('/').filter(Boolean);
    let curr = root;
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i];
      let next = curr.dirs.get(seg);
      if (!next) {
        next = { files: new Map(), dirs: new Map() };
        curr.dirs.set(seg, next);
      }
      curr = next;
    }
    curr.files.set(segments[segments.length - 1], content);
  }

  const treeHash = writeTreeRecursive(root, nextObjects, now);
  return { treeHash, updatedObjects: nextObjects };
}

export function buildAsciiVisualDag(state: GitState): string {
  if (!state.initialized) {
    return '(repository not initialized — run `mygit init`)';
  }
  const commits = Object.values(state.objects)
    .filter((o) => o.type === 'commit' && o.commitMeta)
    .sort((a, b) => b.createdAt - a.createdAt);

  if (commits.length === 0) {
    const looseTrees = Object.values(state.objects).filter((o) => o.type === 'tree');
    const looseBlobs = Object.values(state.objects).filter((o) => o.type === 'blob');
    if (looseTrees.length === 0 && looseBlobs.length === 0) {
      return '(no objects in .git/objects yet)';
    }
    const lines = ['(uncommitted loose objects)'];
    for (const t of looseTrees) {
      lines.push(`  tree ${t.hash.slice(0, 7)} (${t.treeEntries?.length ?? 0} entries)`);
      t.treeEntries?.forEach((e, idx, arr) => {
        const branch = idx === arr.length - 1 ? '└─' : '├─';
        lines.push(`    ${branch} ${e.type} ${e.hash.slice(0, 7)}  ${e.name}`);
      });
    }
    for (const b of looseBlobs) {
      lines.push(`  blob ${b.hash.slice(0, 7)} (${b.size} bytes)`);
    }
    return lines.join('\n');
  }

  const lines: string[] = [];

  const renderTree = (treeHash: string, prefix: string) => {
    const treeObj = state.objects[treeHash];
    if (!treeObj || !treeObj.treeEntries) return;
    treeObj.treeEntries.forEach((entry, idx) => {
      const isLast = idx === treeObj.treeEntries!.length - 1;
      const connector = isLast ? '└─' : '├─';
      const childPrefix = prefix + (isLast ? '   ' : '│  ');
      const target = state.objects[entry.hash];
      const meta = entry.type === 'blob' && target ? ` (${target.size}B)` : '';
      lines.push(`${prefix}${connector} ${entry.type} ${entry.hash.slice(0, 7)}  ${entry.name}${meta}`);
      if (entry.type === 'tree') {
        renderTree(entry.hash, childPrefix);
      }
    });
  };

  commits.forEach((commit, idx) => {
    const meta = commit.commitMeta!;
    const isHead = state.headCommit === commit.hash;
    const refTag = isHead ? ` [HEAD -> ${state.headRef.replace('refs/heads/', '')}]` : '';
    const parentStr = meta.parents.length
      ? ` (parent ${meta.parents.map((p) => p.slice(0, 7)).join(', ')})`
      : ' (root)';
    const hasMoreCommits = idx < commits.length - 1;
    const spine = hasMoreCommits ? '│' : ' ';

    lines.push(`* commit ${commit.hash.slice(0, 7)}${refTag} "${meta.message}"${parentStr}`);
    lines.push(`${spine}  └─ tree ${meta.tree.slice(0, 7)}`);
    renderTree(meta.tree, `${spine}     `);
    if (hasMoreCommits) {
      lines.push('│');
    }
  });

  return lines.join('\n');
}

function tokenizeCommand(input: string): string[] {
  const tokens: string[] = [];
  let curr = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        curr += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (curr.length > 0) {
        tokens.push(curr);
        curr = '';
      }
    } else {
      curr += ch;
    }
  }
  if (curr.length > 0) tokens.push(curr);
  return tokens;
}

export function executeGitCommand(state: GitState, rawInput: string): { nextState: GitState; entry?: GitTerminalEntry } {
  const trimmed = rawInput.trim();
  if (!trimmed) return { nextState: state };

  const tokens = tokenizeCommand(trimmed);
  const now = Date.now();
  const makeEntry = (stdout: string, stderr?: string): GitTerminalEntry => ({
    id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
    command: trimmed,
    stdout,
    stderr,
    timestamp: now,
  });

  if (tokens[0] === 'clear') {
    return { nextState: { ...state, terminal: [] } };
  }

  if (tokens[0] === 'help') {
    const helpText = [
      'Available commands:',
      '  mygit init                                        Initialize .git/objects store',
      '  mygit hash-object [-w] <file>                     Compute blob SHA-1 (-w writes zlib object)',
      '  mygit cat-file -p|-t|-s <hash>                    Inspect decompressed object payload, type, or size',
      '  mygit write-tree                                  Write working files as tree + blob objects',
      '  mygit commit-tree <tree> [-p <parent>] -m "<msg>" Create commit object referencing tree',
      '  mygit --visual-dag                                Print Commit -> Tree -> Blob ASCII DAG',
      '  mygit ls-objects                                  List all objects in .git/objects',
      '  mygit ls-files                                    List files in working tree',
      '  clear                                             Clear terminal output',
    ].join('\n');
    const entry = makeEntry(helpText);
    return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
  }

  if (tokens[0] !== 'mygit' && tokens[0] !== 'git') {
    const entry = makeEntry('', `sh: command not found: ${tokens[0]} (try 'mygit help' or 'help')`);
    return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
  }

  const sub = tokens[1];
  if (!sub || sub === 'help' || sub === '--help') {
    return executeGitCommand(state, 'help');
  }

  if (sub === 'init') {
    const entry = makeEntry(
      state.initialized
        ? 'Reinitialized existing Git repository in ./.git/'
        : 'Initialized empty Git repository in ./.git/ (objects/, refs/heads/, HEAD)'
    );
    return {
      nextState: {
        ...state,
        initialized: true,
        terminal: [...state.terminal, entry],
      },
      entry,
    };
  }

  if (sub === '--visual-dag') {
    const ascii = buildAsciiVisualDag(state);
    const entry = makeEntry(ascii);
    return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
  }

  if (sub === 'ls-files') {
    const fileList = Object.keys(state.files).sort().join('\n') || '(working tree empty)';
    const entry = makeEntry(fileList);
    return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
  }

  if (!state.initialized) {
    const entry = makeEntry('', 'fatal: not a git repository (run `mygit init` first)');
    return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
  }

  if (sub === 'ls-objects') {
    const objs = Object.values(state.objects).sort((a, b) => a.createdAt - b.createdAt);
    const out =
      objs.length === 0
        ? '(no objects written yet)'
        : objs
            .map(
              (o) =>
                `${o.hash}  ${o.type.padEnd(6)}  ${String(o.size).padStart(5)}B raw  ${String(o.compressedBytes.length).padStart(4)}B zlib  ${o.storagePath}`
            )
            .join('\n');
    const entry = makeEntry(out);
    return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
  }

  if (sub === 'hash-object') {
    const writeFlag = tokens.includes('-w');
    const fileArg = tokens.slice(2).find((t) => !t.startsWith('-'));
    if (!fileArg) {
      const entry = makeEntry('', 'usage: mygit hash-object [-w] <file>');
      return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
    }
    const content = state.files[fileArg];
    if (content === undefined) {
      const entry = makeEntry('', `fatal: could not open '${fileArg}' for reading: No such file`);
      return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
    }
    const obj = buildGitObject('blob', encoder.encode(content), now);
    const nextObjects = writeFlag ? { ...state.objects, [obj.hash]: obj } : state.objects;
    const note = writeFlag ? `\n  wrote ${obj.storagePath} (${obj.compressedBytes.length}B zlib)` : '';
    const entry = makeEntry(`${obj.hash}${note}`);
    return {
      nextState: { ...state, objects: nextObjects, terminal: [...state.terminal, entry] },
      entry,
    };
  }

  if (sub === 'cat-file') {
    const flag = tokens[2];
    const hashArg = tokens[3];
    if (!flag || !hashArg || !['-p', '-t', '-s'].includes(flag)) {
      const entry = makeEntry('', 'usage: mygit cat-file (-p | -t | -s) <object-hash>');
      return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
    }
    const resolved = resolveHashPrefix(state.objects, hashArg);
    if (resolved.error || !resolved.obj) {
      const entry = makeEntry('', resolved.error || 'fatal: object not found');
      return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
    }
    const obj = resolved.obj;
    let out = '';
    if (flag === '-t') out = obj.type;
    else if (flag === '-s') out = String(obj.size);
    else out = formatCatFilePretty(obj);

    const entry = makeEntry(out);
    return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
  }

  if (sub === 'write-tree') {
    if (Object.keys(state.files).length === 0) {
      const entry = makeEntry('', 'fatal: working tree has no files to write');
      return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
    }
    const { treeHash, updatedObjects } = buildTreeFromFiles(state.files, state.objects, now);
    const entry = makeEntry(treeHash);
    return {
      nextState: { ...state, objects: updatedObjects, terminal: [...state.terminal, entry] },
      entry,
    };
  }

  if (sub === 'commit-tree') {
    const treeArg = tokens[2];
    if (!treeArg || treeArg.startsWith('-')) {
      const entry = makeEntry('', 'usage: mygit commit-tree <tree_hash> [-p <parent_hash>] -m "<message>"');
      return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
    }
    const resolvedTree = resolveHashPrefix(state.objects, treeArg);
    if (resolvedTree.error || !resolvedTree.obj || resolvedTree.obj.type !== 'tree') {
      const entry = makeEntry('', `fatal: not a valid tree object: ${treeArg}`);
      return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
    }

    const parents: string[] = [];
    let message = '';
    for (let i = 3; i < tokens.length; i++) {
      if (tokens[i] === '-p' && tokens[i + 1]) {
        const resP = resolveHashPrefix(state.objects, tokens[i + 1]);
        if (resP.error || !resP.obj || resP.obj.type !== 'commit') {
          const entry = makeEntry('', `fatal: not a valid parent commit: ${tokens[i + 1]}`);
          return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
        }
        parents.push(resP.obj.hash);
        i++;
      } else if (tokens[i] === '-m' && tokens[i + 1]) {
        message = tokens[i + 1];
        i++;
      }
    }

    if (!message) {
      const entry = makeEntry('', 'fatal: commit message required (-m "<message>")');
      return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
    }

    const unixTs = Math.floor(now / 1000);
    const lines = [`tree ${resolvedTree.obj.hash}`];
    for (const p of parents) lines.push(`parent ${p}`);
    lines.push(`author Systems Engineer <eng@local> ${unixTs} +0000`);
    lines.push(`committer Systems Engineer <eng@local> ${unixTs} +0000`);
    lines.push('');
    lines.push(message);

    const commitPayload = encoder.encode(`${lines.join('\n')}\n`);
    const commitObj = buildGitObject('commit', commitPayload, now);
    const nextObjects = { ...state.objects, [commitObj.hash]: commitObj };
    const entry = makeEntry(commitObj.hash);
    return {
      nextState: {
        ...state,
        headCommit: commitObj.hash,
        objects: nextObjects,
        terminal: [...state.terminal, entry],
      },
      entry,
    };
  }

  const entry = makeEntry('', `mygit: '${sub}' is not a mygit command. Run 'help' for supported plumbing commands.`);
  return { nextState: { ...state, terminal: [...state.terminal, entry] }, entry };
}

export function createEmptyGitState(): GitState {
  return {
    initialized: false,
    headRef: 'refs/heads/main',
    headCommit: null,
    files: {
      'README.md': '# Object Store\nContent-addressed storage using SHA-1 + zlib.\n',
      'src/hash.py': 'import hashlib, zlib\n\ndef hash_blob(data: bytes) -> str:\n    raw = f"blob {len(data)}\\0".encode() + data\n    return hashlib.sha1(raw).hexdigest()\n',
    },
    objects: {},
    terminal: [],
  };
}

export function createSeededGitState(): GitState {
  const baseTs = 1740000000000;
  let state: GitState = {
    initialized: true,
    headRef: 'refs/heads/main',
    headCommit: null,
    files: {
      'README.md': '# Object Store\nContent-addressed storage using SHA-1 + zlib.\n',
      'src/hash.py': 'import hashlib\n\ndef sha1_hex(raw: bytes) -> str:\n    return hashlib.sha1(raw).hexdigest()\n',
    },
    objects: {},
    terminal: [],
  };

  // Commit 1
  const t1 = buildTreeFromFiles(state.files, state.objects, baseTs);
  state.objects = t1.updatedObjects;
  const c1Payload = encoder.encode(
    `tree ${t1.treeHash}\nauthor Systems Engineer <eng@local> 1740000000 +0000\ncommitter Systems Engineer <eng@local> 1740000000 +0000\n\nInitial blob and tree layout\n`
  );
  const c1 = buildGitObject('commit', c1Payload, baseTs + 1000);
  state.objects[c1.hash] = c1;
  state.headCommit = c1.hash;

  // Commit 2: update src/hash.py and add config.ini
  state.files = {
    ...state.files,
    'src/hash.py': 'import hashlib, zlib\n\ndef store_blob(data: bytes) -> tuple[str, bytes]:\n    raw = f"blob {len(data)}\\0".encode() + data\n    return hashlib.sha1(raw).hexdigest(), zlib.compress(raw)\n',
    'config.ini': '[core]\n\trepositoryformatversion = 0\n\tcompression = 6\n',
  };
  const t2 = buildTreeFromFiles(state.files, state.objects, baseTs + 60000);
  state.objects = t2.updatedObjects;
  const c2Payload = encoder.encode(
    `tree ${t2.treeHash}\nparent ${c1.hash}\nauthor Systems Engineer <eng@local> 1740000060 +0000\ncommitter Systems Engineer <eng@local> 1740000060 +0000\n\nAdd zlib compression helper and core config\n`
  );
  const c2 = buildGitObject('commit', c2Payload, baseTs + 61000);
  state.objects[c2.hash] = c2;
  state.headCommit = c2.hash;

  state.terminal = [
    {
      id: 'seed-1',
      command: 'mygit init',
      stdout: 'Initialized empty Git repository in ./.git/ (objects/, refs/heads/, HEAD)',
      timestamp: baseTs,
    },
    {
      id: 'seed-2',
      command: 'mygit write-tree',
      stdout: t1.treeHash,
      timestamp: baseTs + 500,
    },
    {
      id: 'seed-3',
      command: `mygit commit-tree ${t1.treeHash.slice(0, 7)} -m "Initial blob and tree layout"`,
      stdout: c1.hash,
      timestamp: baseTs + 1000,
    },
    {
      id: 'seed-4',
      command: `mygit commit-tree ${t2.treeHash.slice(0, 7)} -p ${c1.hash.slice(0, 7)} -m "Add zlib compression helper and core config"`,
      stdout: c2.hash,
      timestamp: baseTs + 61000,
    },
  ];

  return state;
}
