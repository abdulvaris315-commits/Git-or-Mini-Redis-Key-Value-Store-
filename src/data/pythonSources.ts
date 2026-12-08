export const MYGIT_PYTHON_SOURCE = `#!/usr/bin/env python3
"""Minimal Git plumbing implementation using Python stdlib only."""

import hashlib
import os
import sys
import time
import zlib

GIT_DIR = ".git"


def obj_path(sha1_hex: str) -> str:
    return os.path.join(GIT_DIR, "objects", sha1_hex[:2], sha1_hex[2:])


def write_object(obj_type: str, payload: bytes, write: bool = True) -> str:
    header = f"{obj_type} {len(payload)}\\0".encode("utf-8")
    raw = header + payload
    sha1_hex = hashlib.sha1(raw).hexdigest()
    if write:
        path = obj_path(sha1_hex)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        if not os.path.exists(path):
            with open(path, "wb") as f:
                f.write(zlib.compress(raw))
    return sha1_hex


def read_object(prefix: str) -> tuple[str, str, bytes]:
    prefix = prefix.lower()
    obj_root = os.path.join(GIT_DIR, "objects")
    sub = os.path.join(obj_root, prefix[:2])
    if not os.path.isdir(sub):
        raise FileNotFoundError(f"fatal: Not a valid object name {prefix}")
    matches = [prefix[:2] + name for name in os.listdir(sub) if (prefix[:2] + name).startswith(prefix)]
    if len(matches) != 1:
        raise FileNotFoundError(f"fatal: Not a unique object name {prefix}")
    full_hash = matches[0]
    with open(obj_path(full_hash), "rb") as f:
        raw = zlib.decompress(f.read())
    nul = raw.index(b"\\x00")
    header = raw[:nul].decode("utf-8")
    obj_type, _size = header.split(" ", 1)
    return full_hash, obj_type, raw[nul + 1 :]


def parse_tree(payload: bytes) -> list[tuple[str, str, str]]:
    entries = []
    i = 0
    while i < len(payload):
        space = payload.index(b" ", i)
        mode = payload[i:space].decode("utf-8")
        nul = payload.index(b"\\x00", space + 1)
        name = payload[space + 1 : nul].decode("utf-8")
        sha1_hex = payload[nul + 1 : nul + 21].hex()
        entries.append((mode, name, sha1_hex))
        i = nul + 21
    return entries


def cmd_init() -> None:
    os.makedirs(os.path.join(GIT_DIR, "objects"), exist_ok=True)
    os.makedirs(os.path.join(GIT_DIR, "refs", "heads"), exist_ok=True)
    head_file = os.path.join(GIT_DIR, "HEAD")
    if not os.path.exists(head_file):
        with open(head_file, "w", encoding="utf-8") as f:
            f.write("ref: refs/heads/main\\n")
    print(f"Initialized empty Git repository in {os.path.abspath(GIT_DIR)}")


def cmd_hash_object(args: list[str]) -> None:
    write = "-w" in args
    files = [a for a in args if not a.startswith("-")]
    if not files:
        sys.exit("usage: mygit.py hash-object [-w] <file>")
    with open(files[0], "rb") as f:
        data = f.read()
    print(write_object("blob", data, write=write))


def cmd_cat_file(args: list[str]) -> None:
    if len(args) != 2 or args[0] not in ("-p", "-t", "-s"):
        sys.exit("usage: mygit.py cat-file (-p|-t|-s) <hash>")
    flag, target = args
    _, obj_type, payload = read_object(target)
    if flag == "-t":
        print(obj_type)
    elif flag == "-s":
        print(len(payload))
    elif obj_type == "tree":
        for mode, name, sha1_hex in parse_tree(payload):
            kind = "tree" if mode in ("40000", "040000") else "blob"
            print(f"{mode.zfill(6)} {kind} {sha1_hex}\\t{name}")
    else:
        sys.stdout.buffer.write(payload)


def write_tree_dir(directory: str = ".") -> str:
    items = []
    for name in sorted(os.listdir(directory)):
        if name == GIT_DIR:
            continue
        full = os.path.join(directory, name)
        if os.path.isdir(full):
            sub_hash = write_tree_dir(full)
            items.append((name + "/", "40000", name, sub_hash))
        elif os.path.isfile(full):
            with open(full, "rb") as f:
                blob_hash = write_object("blob", f.read(), write=True)
            items.append((name, "100644", name, blob_hash))
    items.sort(key=lambda x: x[0])
    payload = b"".join(
        f"{mode} {name}\\0".encode("utf-8") + bytes.fromhex(sha1_hex)
        for _, mode, name, sha1_hex in items
    )
    return write_object("tree", payload, write=True)


def cmd_commit_tree(args: list[str]) -> None:
    if not args:
        sys.exit('usage: mygit.py commit-tree <tree> [-p <parent>] -m "<msg>"')
    tree_hash, obj_type, _ = read_object(args[0])
    if obj_type != "tree":
        sys.exit(f"fatal: {args[0]} is not a tree")
    parents: list[str] = []
    message = ""
    i = 1
    while i < len(args):
        if args[i] == "-p" and i + 1 < len(args):
            p_hash, p_type, _ = read_object(args[i + 1])
            if p_type != "commit":
                sys.exit(f"fatal: {args[i + 1]} is not a commit")
            parents.append(p_hash)
            i += 2
        elif args[i] == "-m" and i + 1 < len(args):
            message = args[i + 1]
            i += 2
        else:
            i += 1
    if not message:
        sys.exit("fatal: commit message required (-m)")
    ts = int(time.time())
    lines = [f"tree {tree_hash}"]
    lines.extend(f"parent {p}" for p in parents)
    lines.append(f"author Systems Engineer <eng@local> {ts} +0000")
    lines.append(f"committer Systems Engineer <eng@local> {ts} +0000")
    lines.append("")
    lines.append(message)
    commit_hash = write_object("commit", ("\\n".join(lines) + "\\n").encode("utf-8"))
    ref_main = os.path.join(GIT_DIR, "refs", "heads", "main")
    with open(ref_main, "w", encoding="utf-8") as f:
        f.write(commit_hash + "\\n")
    print(commit_hash)


def print_tree_ascii(tree_hash: str, prefix: str) -> None:
    _, _, payload = read_object(tree_hash)
    entries = parse_tree(payload)
    for idx, (mode, name, sha1_hex) in enumerate(entries):
        is_last = idx == len(entries) - 1
        branch = "└─" if is_last else "├─"
        kind = "tree" if mode in ("40000", "040000") else "blob"
        print(f"{prefix}{branch} {kind} {sha1_hex[:7]}  {name}")
        if kind == "tree":
            print_tree_ascii(sha1_hex, prefix + ("   " if is_last else "│  "))


def cmd_visual_dag() -> None:
    ref_main = os.path.join(GIT_DIR, "refs", "heads", "main")
    if not os.path.exists(ref_main):
        print("(no commits on refs/heads/main)")
        return
    curr = open(ref_main, encoding="utf-8").read().strip()
    while curr:
        _, _, payload = read_object(curr)
        text = payload.decode("utf-8")
        hdr, _, body = text.partition("\\n\\n")
        tree_hash = ""
        parent_hash = ""
        for line in hdr.splitlines():
            if line.startswith("tree "):
                tree_hash = line[5:].strip()
            elif line.startswith("parent ") and not parent_hash:
                parent_hash = line[7:].strip()
        msg = body.strip().splitlines()[0] if body.strip() else ""
        parent_note = f"(parent {parent_hash[:7]})" if parent_hash else "(root)"
        spine = "│" if parent_hash else " "
        print(f'* commit {curr[:7]} "{msg}" {parent_note}')
        print(f"{spine}  └─ tree {tree_hash[:7]}")
        print_tree_ascii(tree_hash, f"{spine}     ")
        if parent_hash:
            print("│")
        curr = parent_hash


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit("usage: mygit.py <init|hash-object|cat-file|write-tree|commit-tree|--visual-dag>")
    cmd = sys.argv[1]
    rest = sys.argv[2:]
    if cmd == "init":
        cmd_init()
    elif cmd == "hash-object":
        cmd_hash_object(rest)
    elif cmd == "cat-file":
        cmd_cat_file(rest)
    elif cmd == "write-tree":
        print(write_tree_dir("."))
    elif cmd == "commit-tree":
        cmd_commit_tree(rest)
    elif cmd == "--visual-dag":
        cmd_visual_dag()
    else:
        sys.exit(f"mygit: unknown command '{cmd}'")


if __name__ == "__main__":
    main()
`;

export const MINIREDIS_PYTHON_SOURCE = `#!/usr/bin/env python3
"""Minimal TCP Redis server: RESP2, TTL, appendonly.aof persistence, and LRU eviction."""

from collections import OrderedDict
import os
import socket
import sys
import threading
import time

HOST = "127.0.0.1"
PORT = 6379
AOF_FILE = "appendonly.aof"


def encode_simple(msg: str) -> bytes:
    return f"+{msg}\\r\\n".encode("utf-8")


def encode_error(msg: str) -> bytes:
    return f"-{msg}\\r\\n".encode("utf-8")


def encode_int(val: int) -> bytes:
    return f":{val}\\r\\n".encode("utf-8")


def encode_bulk(val: str | None) -> bytes:
    if val is None:
        return b"$-1\\r\\n"
    raw = val.encode("utf-8")
    return f"$\{len(raw)}\\r\\n".encode("utf-8") + raw + b"\\r\\n"


def encode_array(items: list[str]) -> bytes:
    return f"*{len(items)}\\r\\n".encode("utf-8") + b"".join(encode_bulk(x) for x in items)


def encode_command(args: list[str]) -> bytes:
    return encode_array(args)


def read_resp_frame(stream) -> list[str] | None:
    line = stream.readline()
    if not line:
        return None
    if line.startswith(b"*"):
        count = int(line[1:].strip())
        args = []
        for _ in range(count):
            hdr = stream.readline()
            if not hdr.startswith(b"$"):
                raise ValueError("Invalid RESP bulk string header")
            length = int(hdr[1:].strip())
            data = stream.read(length)
            stream.read(2)  # CRLF
            args.append(data.decode("utf-8"))
        return args
    return line.decode("utf-8").strip().split()


class MiniRedisStore:
    def __init__(self, maxmemory: int = 0, policy: str = "allkeys-lru", aof_path: str = AOF_FILE):
        self.lock = threading.Lock()
        self.data: OrderedDict[str, str] = OrderedDict()
        self.expires: dict[str, float] = {}
        self.maxmemory = maxmemory
        self.policy = policy
        self.aof_path = aof_path
        self.replay_aof()

    def _is_expired(self, key: str, now: float) -> bool:
        exp = self.expires.get(key)
        if exp is not None and exp <= now:
            self.data.pop(key, None)
            self.expires.pop(key, None)
            return True
        return False

    def _purge_expired(self, now: float) -> None:
        stale = [k for k, exp in self.expires.items() if exp <= now]
        for k in stale:
            self.data.pop(k, None)
            self.expires.pop(k, None)

    def _ensure_capacity(self, incoming_key: str) -> bytes | None:
        if incoming_key in self.data or self.maxmemory <= 0:
            return None
        if len(self.data) < self.maxmemory:
            return None
        if self.policy == "noeviction":
            return encode_error("OOM command not allowed when used memory > 'maxmemory'.")
        while len(self.data) >= self.maxmemory and self.data:
            victim, _ = self.data.popitem(last=False)
            self.expires.pop(victim, None)
        return None

    def _append_aof(self, args: list[str]) -> None:
        with open(self.aof_path, "ab") as f:
            f.write(encode_command(args))
            f.flush()
            os.fsync(f.fileno())

    def replay_aof(self) -> int:
        if not os.path.exists(self.aof_path):
            return 0
        count = 0
        with open(self.aof_path, "rb") as f:
            while True:
                args = read_resp_frame(f)
                if args is None:
                    break
                if args:
                    self.execute(args, persist=False)
                    count += 1
        return count

    def rewrite_aof(self) -> None:
        tmp_path = self.aof_path + ".tmp"
        now = time.time()
        self._purge_expired(now)
        with open(tmp_path, "wb") as f:
            for key, value in self.data.items():
                f.write(encode_command(["SET", key, value]))
                exp = self.expires.get(key)
                if exp is not None:
                    rem = max(1, int(exp - now))
                    f.write(encode_command(["EXPIRE", key, str(rem)]))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, self.aof_path)

    def execute(self, args: list[str], persist: bool = True) -> bytes:
        if not args:
            return encode_error("ERR empty command")
        cmd = args[0].upper()
        now = time.time()

        with self.lock:
            self._purge_expired(now)

            if cmd == "PING":
                return encode_bulk(args[1]) if len(args) > 1 else encode_simple("PONG")

            if cmd == "SET":
                if len(args) < 3:
                    return encode_error("ERR wrong number of arguments for 'set' command")
                key, val = args[1], args[2]
                ttl_sec = None
                if len(args) >= 5 and args[3].upper() == "EX":
                    ttl_sec = int(args[4])
                    if ttl_sec <= 0:
                        return encode_error("ERR invalid expire time in set")
                oom = self._ensure_capacity(key)
                if oom:
                    return oom
                self.data[key] = val
                self.data.move_to_end(key)
                if ttl_sec is not None:
                    self.expires[key] = now + ttl_sec
                else:
                    self.expires.pop(key, None)
                if persist:
                    self._append_aof(args)
                return encode_simple("OK")

            if cmd == "GET":
                if len(args) != 2:
                    return encode_error("ERR wrong number of arguments for 'get' command")
                key = args[1]
                if key not in self.data or self._is_expired(key, now):
                    return encode_bulk(None)
                self.data.move_to_end(key)
                return encode_bulk(self.data[key])

            if cmd in ("DEL", "DELETE"):
                removed = 0
                for key in args[1:]:
                    if key in self.data:
                        del self.data[key]
                        self.expires.pop(key, None)
                        removed += 1
                if removed and persist:
                    self._append_aof(args)
                return encode_int(removed)

            if cmd == "SAVE":
                self.rewrite_aof()
                return encode_simple("OK")

            if cmd == "EXISTS":
                return encode_int(sum(1 for k in args[1:] if k in self.data))

            if cmd in ("INCR", "DECR"):
                if len(args) != 2:
                    return encode_error(f"ERR wrong number of arguments for '{cmd.lower()}' command")
                key = args[1]
                if key not in self.data:
                    oom = self._ensure_capacity(key)
                    if oom:
                        return oom
                    curr = 0
                else:
                    try:
                        curr = int(self.data[key])
                    except ValueError:
                        return encode_error("ERR value is not an integer or out of range")
                nxt = curr + 1 if cmd == "INCR" else curr - 1
                self.data[key] = str(nxt)
                self.data.move_to_end(key)
                if persist:
                    self._append_aof(args)
                return encode_int(nxt)

            if cmd == "EXPIRE":
                if len(args) != 3:
                    return encode_error("ERR wrong number of arguments for 'expire' command")
                key, secs = args[1], int(args[2])
                if key not in self.data:
                    return encode_int(0)
                if secs <= 0:
                    del self.data[key]
                    self.expires.pop(key, None)
                else:
                    self.expires[key] = now + secs
                    self.data.move_to_end(key)
                if persist:
                    self._append_aof(args)
                return encode_int(1)

            if cmd == "TTL":
                key = args[1]
                if key not in self.data:
                    return encode_int(-2)
                if key not in self.expires:
                    return encode_int(-1)
                return encode_int(max(0, int(self.expires[key] - now)))

            if cmd == "KEYS":
                return encode_array(sorted(self.data.keys()))

            if cmd == "CONFIG" and len(args) >= 4 and args[1].upper() == "SET":
                param = args[2].lower()
                if param == "maxmemory":
                    self.maxmemory = max(0, int(args[3]))
                    if self.maxmemory > 0 and self.policy == "allkeys-lru":
                        while len(self.data) > self.maxmemory:
                            victim, _ = self.data.popitem(last=False)
                            self.expires.pop(victim, None)
                    return encode_simple("OK")
                if param == "maxmemory-policy" and args[3] in ("noeviction", "allkeys-lru"):
                    self.policy = args[3]
                    return encode_simple("OK")
                return encode_error(f"ERR invalid CONFIG SET parameter: {param}")

            if cmd == "BGREWRITEAOF":
                self.rewrite_aof()
                return encode_simple("Background append only file rewriting completed")

            return encode_error(f"ERR unknown command '{args[0]}'")


def handle_client(conn: socket.socket, store: MiniRedisStore) -> None:
    stream = conn.makefile("rb")
    try:
        while True:
            args = read_resp_frame(stream)
            if args is None:
                break
            conn.sendall(store.execute(args))
    finally:
        stream.close()
        conn.close()


def serve(host: str = HOST, port: int = PORT) -> None:
    store = MiniRedisStore()
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as srv:
        srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        srv.bind((host, port))
        srv.listen(128)
        print(f"miniredis listening on {host}:{port} (keys restored: {len(store.data)})")
        while True:
            conn, _addr = srv.accept()
            threading.Thread(target=handle_client, args=(conn, store), daemon=True).start()


if __name__ == "__main__":
    p = int(sys.argv[1]) if len(sys.argv) > 1 else PORT
    serve(HOST, p)
`;

export const MINIREDIS_TEST_SOURCE = `#!/usr/bin/env python3
"""Automated integration test suite for miniredis.py over real TCP sockets."""

import os
import socket
import tempfile
import threading
import time
import unittest

from miniredis import MiniRedisStore, encode_command, handle_client


def read_resp_reply(stream) -> str:
    line = stream.readline()
    if not line:
        return ""
    prefix = line[:1]
    body = line[1:-2].decode("utf-8")
    if prefix in (b"+", b"-", b":"):
        return f"{prefix.decode()}{body}"
    if prefix == b"$":
        length = int(body)
        if length == -1:
            return "(nil)"
        payload = stream.read(length).decode("utf-8")
        stream.read(2)
        return payload
    if prefix == b"*":
        count = int(body)
        return "[" + ",".join(read_resp_reply(stream) for _ in range(count)) + "]"
    return body


class RespClient:
    def __init__(self, host: str, port: int):
        self.sock = socket.create_connection((host, port), timeout=3.0)
        self.stream = self.sock.makefile("rb")

    def cmd(self, *args: str) -> str:
        self.sock.sendall(encode_command(list(args)))
        return read_resp_reply(self.stream)

    def close(self) -> None:
        self.stream.close()
        self.sock.close()


class TestMiniRedis(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.aof_path = os.path.join(self.tmpdir.name, "appendonly.aof")
        self.store = MiniRedisStore(maxmemory=0, policy="allkeys-lru", aof_path=self.aof_path)
        self.srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.srv.bind(("127.0.0.1", 0))
        self.srv.listen(32)
        self.port = self.srv.getsockname()[1]
        self.running = True
        self.thread = threading.Thread(target=self._accept_loop, daemon=True)
        self.thread.start()

    def _accept_loop(self) -> None:
        self.srv.settimeout(0.1)
        while self.running:
            try:
                conn, _ = self.srv.accept()
                threading.Thread(target=handle_client, args=(conn, self.store), daemon=True).start()
            except socket.timeout:
                continue
            except OSError:
                break

    def tearDown(self) -> None:
        self.running = False
        self.srv.close()
        self.tmpdir.cleanup()

    def test_crud_and_exists(self) -> None:
        c = RespClient("127.0.0.1", self.port)
        self.assertEqual(c.cmd("PING"), "+PONG")
        self.assertEqual(c.cmd("SET", "k1", "alpha"), "+OK")
        self.assertEqual(c.cmd("GET", "k1"), "alpha")
        self.assertEqual(c.cmd("EXISTS", "k1", "missing"), ":1")
        self.assertEqual(c.cmd("DELETE", "k1"), ":1")
        self.assertEqual(c.cmd("GET", "k1"), "(nil)")
        c.close()

    def test_expiration_and_ttl(self) -> None:
        c = RespClient("127.0.0.1", self.port)
        self.assertEqual(c.cmd("SET", "ephemeral", "v", "EX", "1"), "+OK")
        self.assertIn(c.cmd("TTL", "ephemeral"), (":0", ":1"))
        time.sleep(1.15)
        self.assertEqual(c.cmd("GET", "ephemeral"), "(nil)")
        self.assertEqual(c.cmd("TTL", "ephemeral"), ":-2")
        c.close()

    def test_concurrent_clients_incr(self) -> None:
        def worker() -> None:
            cli = RespClient("127.0.0.1", self.port)
            for _ in range(50):
                cli.cmd("INCR", "shared_counter")
            cli.close()

        threads = [threading.Thread(target=worker) for _ in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        c = RespClient("127.0.0.1", self.port)
        self.assertEqual(c.cmd("GET", "shared_counter"), "400")
        c.close()

    def test_aof_crash_recovery_and_rewrite(self) -> None:
        c = RespClient("127.0.0.1", self.port)
        for _ in range(5):
            c.cmd("INCR", "hits")
        c.cmd("SET", "temp", "drop")
        c.cmd("DEL", "temp")
        raw_size_before = os.path.getsize(self.aof_path)
        c.cmd("BGREWRITEAOF")
        raw_size_after = os.path.getsize(self.aof_path)
        self.assertLess(raw_size_after, raw_size_before)
        c.close()

        recovered = MiniRedisStore(aof_path=self.aof_path)
        self.assertEqual(recovered.data.get("hits"), "5")
        self.assertNotIn("temp", recovered.data)

    def test_lru_eviction_and_noeviction_oom(self) -> None:
        c = RespClient("127.0.0.1", self.port)
        c.cmd("CONFIG", "SET", "maxmemory", "2")
        c.cmd("CONFIG", "SET", "maxmemory-policy", "allkeys-lru")
        c.cmd("SET", "a", "1")
        c.cmd("SET", "b", "2")
        c.cmd("GET", "a")  # promote 'a' to MRU; 'b' becomes LRU victim
        c.cmd("SET", "c", "3")
        self.assertEqual(c.cmd("GET", "b"), "(nil)")
        self.assertEqual(c.cmd("GET", "a"), "1")

        c.cmd("CONFIG", "SET", "maxmemory-policy", "noeviction")
        self.assertTrue(c.cmd("SET", "d", "4").startswith("-OOM"))
        c.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
`;

export const MINIREDIS_BENCH_SOURCE = `#!/usr/bin/env python3
"""Reproducible TCP RESP2 benchmark harness for miniredis.py vs redis-server."""

import argparse
import socket
import statistics
import threading
import time

from miniredis import encode_command


def read_one_reply(stream) -> None:
    line = stream.readline()
    if line.startswith(b"$"):
        n = int(line[1:-2])
        if n >= 0:
            stream.read(n + 2)
    elif line.startswith(b"*"):
        cnt = int(line[1:-2])
        for _ in range(cnt):
            read_one_reply(stream)


def run_workload(
    host: str,
    port: int,
    workload: str,
    total_requests: int,
    clients: int,
    pipeline: int,
) -> dict[str, float]:
    payload = "x" * 64
    per_client = total_requests // clients
    latencies_ms: list[float] = []
    lock = threading.Lock()

    # Warmup keyspace for GET/mixed workloads
    if workload in ("get", "mixed"):
        with socket.create_connection((host, port), timeout=5.0) as s:
            st = s.makefile("rb")
            for i in range(1000):
                s.sendall(encode_command(["SET", f"bench:k{i}", payload]))
                read_one_reply(st)

    def worker(wid: int) -> None:
        local_lat: list[float] = []
        with socket.create_connection((host, port), timeout=10.0) as sock:
            stream = sock.makefile("rb")
            sent = 0
            while sent < per_client:
                batch = min(pipeline, per_client - sent)
                frames = []
                for b in range(batch):
                    idx = (wid * per_client + sent + b) % 1000
                    if workload == "set":
                        frames.append(encode_command(["SET", f"bench:k{idx}", payload]))
                    elif workload == "get":
                        frames.append(encode_command(["GET", f"bench:k{idx}"]))
                    elif workload == "incr":
                        frames.append(encode_command(["INCR", f"bench:cnt:{idx % 16}"]))
                    else:
                        if (sent + b) % 5 == 0:
                            frames.append(encode_command(["SET", f"bench:k{idx}", payload]))
                        else:
                            frames.append(encode_command(["GET", f"bench:k{idx}"]))
                t0 = time.perf_counter()
                sock.sendall(b"".join(frames))
                for _ in range(batch):
                    read_one_reply(stream)
                dt_ms = (time.perf_counter() - t0) * 1000.0
                local_lat.append(dt_ms / batch)
                sent += batch
        with lock:
            latencies_ms.extend(local_lat)

    t_start = time.perf_counter()
    threads = [threading.Thread(target=worker, args=(i,)) for i in range(clients)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    elapsed = time.perf_counter() - t_start

    latencies_ms.sort()
    p50 = statistics.median(latencies_ms)
    p99 = latencies_ms[min(len(latencies_ms) - 1, int(len(latencies_ms) * 0.99))]
    return {
        "ops_sec": total_requests / elapsed,
        "p50_ms": p50,
        "p99_ms": p99,
        "elapsed_s": elapsed,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Benchmark miniredis.py and/or redis-server")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--miniredis-port", type=int, default=6380)
    ap.add_argument("--redis-port", type=int, default=6379)
    ap.add_argument("--requests", type=int, default=50000)
    ap.add_argument("--clients", type=int, default=16)
    ap.add_argument("--pipeline", type=int, default=1)
    args = ap.parse_args()

    print(f"| Workload | Target | ops/sec | p50 (ms) | p99 (ms) |")
    print(f"| --- | --- | ---: | ---: | ---: |")
    for wl in ("set", "get", "mixed", "incr"):
        for label, port in (("miniredis.py", args.miniredis_port), ("redis-server", args.redis_port)):
            try:
                res = run_workload(args.host, port, wl, args.requests, args.clients, args.pipeline)
                print(
                    f"| {wl.upper()} (c={args.clients}, P={args.pipeline}) | {label} | "
                    f"{res['ops_sec']:,.0f} | {res['p50_ms']:.3f} | {res['p99_ms']:.3f} |"
                )
            except OSError as exc:
                print(f"| {wl.upper()} | {label} | unavailable ({exc}) | - | - |")


if __name__ == "__main__":
    main()
`;

