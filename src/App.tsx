import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { RotateCcw } from 'lucide-react';
import {
  GitState,
  createSeededGitState,
  executeGitCommand,
} from './engine/gitEngine';
import {
  RedisState,
  createSeededRedisState,
  executeRedisCommand,
  purgeExpiredKeys,
} from './engine/redisEngine';
import {
  MYGIT_PYTHON_SOURCE,
  MINIREDIS_PYTHON_SOURCE,
  MINIREDIS_TEST_SOURCE,
  MINIREDIS_BENCH_SOURCE,
} from './data/pythonSources';
import { GitPlumbingTab } from './components/git/GitPlumbingTab';
import { GitDagTab } from './components/git/GitDagTab';
import { RedisCliTab } from './components/redis/RedisCliTab';
import { RedisAofLruTab } from './components/redis/RedisAofLruTab';
import { RedisProtocolTestsTab } from './components/redis/RedisProtocolTestsTab';
import { RedisBenchmarkTab } from './components/redis/RedisBenchmarkTab';
import { CodeViewer } from './components/CodeViewer';

type WorkspaceMode = 'git' | 'redis';
type GitTab = 'plumbing' | 'dag' | 'source';
type RedisTab = 'cli' | 'aof-lru' | 'protocol-tests' | 'benchmarks' | 'source';
type RedisSourceFile = 'server' | 'tests' | 'bench';

const GIT_TABS: Array<{ id: GitTab; label: string }> = [
  { id: 'plumbing', label: 'Plumbing Terminal' },
  { id: 'dag', label: 'Visual DAG' },
  { id: 'source', label: 'mygit.py' },
];

const REDIS_TABS: Array<{ id: RedisTab; label: string }> = [
  { id: 'cli', label: 'CLI, Wire & Keyspace' },
  { id: 'aof-lru', label: 'AOF & LRU Eviction' },
  { id: 'protocol-tests', label: 'Protocol & Tests' },
  { id: 'benchmarks', label: 'Benchmarks & Report' },
  { id: 'source', label: 'Python Suite' },
];

export default function App() {
  const [mode, setMode] = useState<WorkspaceMode>('redis');
  const [gitTab, setGitTab] = useState<GitTab>('plumbing');
  const [redisTab, setRedisTab] = useState<RedisTab>('cli');
  const [redisSourceFile, setRedisSourceFile] = useState<RedisSourceFile>('server');

  const [gitState, setGitState] = useState<GitState>(() => createSeededGitState());
  const [redisState, setRedisState] = useState<RedisState>(() => createSeededRedisState());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // 1s active TTL ticker for Mini Redis
  useEffect(() => {
    const id = window.setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      setRedisState((prev) => purgeExpiredKeys(prev, t));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const handleRunGitCommand = useCallback((cmd: string) => {
    setGitState((prev) => executeGitCommand(prev, cmd).nextState);
  }, []);

  const handleUpdateGitFile = useCallback((path: string, content: string) => {
    setGitState((prev) => ({
      ...prev,
      files: { ...prev.files, [path]: content },
    }));
  }, []);

  const handleCreateGitFile = useCallback((path: string, content: string) => {
    setGitState((prev) => ({
      ...prev,
      files: { ...prev.files, [path]: content },
    }));
  }, []);

  const handleDeleteGitFile = useCallback((path: string) => {
    setGitState((prev) => {
      const nextFiles = { ...prev.files };
      delete nextFiles[path];
      return { ...prev, files: nextFiles };
    });
  }, []);

  const handleRunRedisCommand = useCallback((cmd: string, clientAddr?: string) => {
    const t = Date.now();
    setNowMs(t);
    setRedisState((prev) => executeRedisCommand(prev, cmd, { clientAddr, now: t }).nextState);
  }, []);

  const handleSimulateRaceCondition = useCallback(
    (key: string, finalValue: number, clientAddr: string) => {
      const t = Date.now();
      setNowMs(t);
      setRedisState((prev) =>
        executeRedisCommand(prev, `SET ${key} ${finalValue}`, { clientAddr, now: t }).nextState
      );
    },
    []
  );

  const handleResetActiveMode = () => {
    if (mode === 'git') {
      setGitState(createSeededGitState());
    } else {
      setNowMs(Date.now());
      setRedisState(createSeededRedisState());
    }
  };

  return (
    <div className="relative min-h-screen bg-[#070a10] text-slate-100 flex flex-col">
      {/* Ambient blurred background layers for glassmorphism depth */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <div
          className="absolute -top-44 -left-32 w-[620px] h-[620px] rounded-full opacity-25 blur-[130px]"
          style={{ background: 'radial-gradient(circle, #1d4ed8 0%, transparent 70%)' }}
        />
        <div
          className="absolute top-1/3 -right-40 w-[560px] h-[560px] rounded-full opacity-20 blur-[140px]"
          style={{ background: 'radial-gradient(circle, #0e7490 0%, transparent 70%)' }}
        />
        <div
          className="absolute -bottom-48 left-1/3 w-[520px] h-[520px] rounded-full opacity-15 blur-[140px]"
          style={{ background: 'radial-gradient(circle, #334155 0%, transparent 70%)' }}
        />
      </div>

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 glass-header">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4 sm:gap-8">
          <span className="text-[15px] font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
            Systems Workbench
          </span>

          {/* Top-level Mode Switcher */}
          <nav
            aria-label="Workspace mode"
            className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.05] border border-white/[0.09]"
          >
            {(
              [
                { id: 'git', label: 'Git Internals' },
                { id: 'redis', label: 'Mini Redis' },
              ] as const
            ).map((item) => {
              const active = mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMode(item.id)}
                  className={`relative px-3.5 sm:px-4 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="mode-switcher-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className="absolute inset-0 rounded-lg bg-white/[0.13] border border-white/[0.12] shadow-sm"
                    />
                  )}
                  <span className="relative z-10">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={handleResetActiveMode}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] rounded-lg transition-all duration-150 active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Reset State</span>
          </button>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="relative z-10 flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-5 flex flex-col gap-5">
        {/* Focused Sub-Tab Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div
            role="tablist"
            aria-label={mode === 'git' ? 'Git internals views' : 'Mini Redis views'}
            className="inline-flex items-center gap-1 p-1 rounded-xl glass-surface-subtle overflow-x-auto max-w-full"
          >
            {mode === 'git'
              ? GIT_TABS.map((t) => {
                  const active = gitTab === t.id;
                  return (
                    <button
                      key={t.id}
                      role="tab"
                      aria-selected={active}
                      type="button"
                      onClick={() => setGitTab(t.id)}
                      className={`relative px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="git-subtab-pill"
                          transition={{ type: 'spring', stiffness: 440, damping: 35 }}
                          className="absolute inset-0 rounded-lg bg-sky-500/18 border border-sky-400/30"
                        />
                      )}
                      <span className="relative z-10">{t.label}</span>
                    </button>
                  );
                })
              : REDIS_TABS.map((t) => {
                  const active = redisTab === t.id;
                  return (
                    <button
                      key={t.id}
                      role="tab"
                      aria-selected={active}
                      type="button"
                      onClick={() => setRedisTab(t.id)}
                      className={`relative px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="redis-subtab-pill"
                          transition={{ type: 'spring', stiffness: 440, damping: 35 }}
                          className="absolute inset-0 rounded-lg bg-sky-500/18 border border-sky-400/30"
                        />
                      )}
                      <span className="relative z-10">{t.label}</span>
                    </button>
                  );
                })}
          </div>

          <div className="text-xs text-slate-400 font-mono tabular-nums">
            {mode === 'git'
              ? `SHA-1 + RFC 1950 zlib · ${Object.keys(gitState.objects).length} objects · ${Object.keys(gitState.files).length} files`
              : `RESP2 TCP · ${Object.keys(redisState.store).length} keys · ${redisState.aofLog.length} AOF frames`}
          </div>
        </div>

        {/* Active View */}
        <AnimatePresence mode="wait">
          <motion.div
            key={`${mode}-${mode === 'git' ? gitTab : redisTab}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="flex-1"
          >
            {mode === 'git' && gitTab === 'plumbing' && (
              <GitPlumbingTab
                gitState={gitState}
                onRunCommand={handleRunGitCommand}
                onUpdateFile={handleUpdateGitFile}
                onCreateFile={handleCreateGitFile}
                onDeleteFile={handleDeleteGitFile}
              />
            )}

            {mode === 'git' && gitTab === 'dag' && <GitDagTab gitState={gitState} />}

            {mode === 'git' && gitTab === 'source' && (
              <CodeViewer
                filename="mygit.py"
                subtitle="Git plumbing CLI, zlib object store, and --visual-dag renderer"
                stdlibModules={['hashlib', 'os', 'sys', 'time', 'zlib']}
                code={MYGIT_PYTHON_SOURCE}
              />
            )}

            {mode === 'redis' && redisTab === 'cli' && (
              <RedisCliTab
                redisState={redisState}
                nowMs={nowMs}
                onRunCommand={handleRunRedisCommand}
                onSimulateRaceCondition={handleSimulateRaceCondition}
              />
            )}

            {mode === 'redis' && redisTab === 'aof-lru' && (
              <RedisAofLruTab
                redisState={redisState}
                nowMs={nowMs}
                onRunCommand={handleRunRedisCommand}
                onReplaceState={setRedisState}
              />
            )}

            {mode === 'redis' && redisTab === 'protocol-tests' && <RedisProtocolTestsTab />}

            {mode === 'redis' && redisTab === 'benchmarks' && <RedisBenchmarkTab />}

            {mode === 'redis' && redisTab === 'source' && (
              <div className="space-y-4">
                <div className="inline-flex items-center gap-1 p-1 rounded-xl glass-surface-subtle">
                  {(
                    [
                      { id: 'server', label: 'miniredis.py' },
                      { id: 'tests', label: 'test_miniredis.py' },
                      { id: 'bench', label: 'bench_miniredis.py' },
                    ] as const
                  ).map((file) => (
                    <button
                      key={file.id}
                      type="button"
                      onClick={() => setRedisSourceFile(file.id)}
                      className={`px-3 py-1.5 text-xs font-mono rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                        redisSourceFile === file.id
                          ? 'bg-white/[0.14] text-white font-medium'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {file.label}
                    </button>
                  ))}
                </div>

                {redisSourceFile === 'server' && (
                  <CodeViewer
                    filename="miniredis.py"
                    subtitle="Concurrent TCP server with RESP2 wire framing, TTL, appendonly.aof, SAVE snapshot, and OrderedDict LRU"
                    stdlibModules={['collections.OrderedDict', 'os', 'socket', 'sys', 'threading', 'time']}
                    code={MINIREDIS_PYTHON_SOURCE}
                  />
                )}
                {redisSourceFile === 'tests' && (
                  <CodeViewer
                    filename="test_miniredis.py"
                    subtitle="Automated TCP socket integration tests covering CRUD, TTL, concurrency, AOF replay, BGREWRITEAOF, and LRU/OOM"
                    stdlibModules={['os', 'socket', 'tempfile', 'threading', 'time', 'unittest']}
                    code={MINIREDIS_TEST_SOURCE}
                  />
                )}
                {redisSourceFile === 'bench' && (
                  <CodeViewer
                    filename="bench_miniredis.py"
                    subtitle="Multi-client pipelined RESP2 TCP benchmark runner comparing miniredis.py against redis-server"
                    stdlibModules={['argparse', 'socket', 'statistics', 'threading', 'time']}
                    code={MINIREDIS_BENCH_SOURCE}
                  />
                )}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
}
