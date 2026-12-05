import { useState, useRef, useEffect, useMemo, FormEvent, KeyboardEvent } from 'react';
import { FilePlus2, Trash2, Terminal, ArrowRight, Hash } from 'lucide-react';
import {
  GitState,
  GitObject,
  formatCatFilePretty,
  formatHexDump,
  formatRawEscaped,
} from '../../engine/gitEngine';

interface GitPlumbingTabProps {
  gitState: GitState;
  onRunCommand: (cmd: string) => void;
  onUpdateFile: (path: string, content: string) => void;
  onCreateFile: (path: string, content: string) => void;
  onDeleteFile: (path: string) => void;
}

type InspectMode = 'parsed' | 'raw' | 'zlib';

export function GitPlumbingTab({
  gitState,
  onRunCommand,
  onUpdateFile,
  onCreateFile,
  onDeleteFile,
}: GitPlumbingTabProps) {
  const fileNames = useMemo(() => Object.keys(gitState.files).sort(), [gitState.files]);
  const [activeFile, setActiveFile] = useState<string>(fileNames[0] ?? 'README.md');
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');

  const [cmdInput, setCmdInput] = useState('');
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const objectList = useMemo(
    () => Object.values(gitState.objects).sort((a, b) => b.createdAt - a.createdAt),
    [gitState.objects]
  );

  const [selectedHash, setSelectedHash] = useState<string | null>(objectList[0]?.hash ?? null);
  const [inspectMode, setInspectMode] = useState<InspectMode>('parsed');

  const terminalEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!gitState.files[activeFile] && fileNames.length > 0) {
      setActiveFile(fileNames[0]);
    }
  }, [fileNames, activeFile, gitState.files]);

  useEffect(() => {
    if ((!selectedHash || !gitState.objects[selectedHash]) && objectList.length > 0) {
      setSelectedHash(objectList[0].hash);
    } else if (objectList.length === 0) {
      setSelectedHash(null);
    }
  }, [objectList, selectedHash, gitState.objects]);

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [gitState.terminal.length]);

  const selectedObj: GitObject | null = selectedHash ? gitState.objects[selectedHash] ?? null : null;

  const latestTree = useMemo(
    () => objectList.find((o) => o.type === 'tree'),
    [objectList]
  );

  const quickCommands = useMemo(() => {
    const chips: string[] = [];
    if (!gitState.initialized) {
      chips.push('mygit init');
    }
    if (activeFile && gitState.files[activeFile] !== undefined) {
      chips.push(`mygit hash-object -w ${activeFile}`);
    }
    chips.push('mygit write-tree');
    if (latestTree) {
      const parentFlag = gitState.headCommit ? ` -p ${gitState.headCommit.slice(0, 7)}` : '';
      chips.push(`mygit commit-tree ${latestTree.hash.slice(0, 7)}${parentFlag} -m "Update working tree"`);
    }
    if (selectedObj) {
      chips.push(`mygit cat-file -p ${selectedObj.hash.slice(0, 7)}`);
      chips.push(`mygit cat-file -t ${selectedObj.hash.slice(0, 7)}`);
    }
    chips.push('mygit --visual-dag');
    return chips;
  }, [gitState.initialized, gitState.files, gitState.headCommit, activeFile, latestTree, selectedObj]);

  const handleSubmitCommand = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = cmdInput.trim();
    if (!trimmed) return;
    setCmdHistory((prev) => [trimmed, ...prev].slice(0, 50));
    setHistoryIdx(-1);
    onRunCommand(trimmed);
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

  const handleAddFile = (e: FormEvent) => {
    e.preventDefault();
    const clean = newFilePath.trim().replace(/^\/+/, '');
    if (!clean) return;
    onCreateFile(clean, `# ${clean}\n`);
    setActiveFile(clean);
    setNewFilePath('');
    setCreatingFile(false);
  };

  const typeTextColor = (type: GitObject['type']) => {
    if (type === 'commit') return 'text-sky-300';
    if (type === 'tree') return 'text-amber-300';
    return 'text-emerald-300';
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
      {/* Left: Git Plumbing Terminal */}
      <section className="lg:col-span-7 glass-panel rounded-2xl flex flex-col min-h-[620px] max-h-[76vh] overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Terminal className="w-4 h-4 text-sky-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
              Git Plumbing Terminal
            </h2>
            <span className="text-xs text-slate-400 truncate">
              {gitState.initialized
                ? `.git initialized · ${objectList.length} objects · HEAD ${gitState.headCommit ? gitState.headCommit.slice(0, 7) : 'unborn'}`
                : 'uninitialized directory'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onRunCommand('clear')}
            className="text-xs text-slate-400 hover:text-slate-200 transition-colors whitespace-nowrap cursor-pointer"
          >
            Clear
          </button>
        </div>

        {/* Quick-run command chips */}
        <div className="px-5 py-2.5 border-b border-white/[0.06] bg-white/[0.015] flex flex-wrap items-center gap-1.5">
          {quickCommands.map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => onRunCommand(cmd)}
              className="px-2.5 py-1 text-[11.5px] font-mono text-slate-300 hover:text-white bg-white/[0.045] hover:bg-sky-500/15 border border-white/[0.08] hover:border-sky-400/35 rounded-md transition-all duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
            >
              {cmd}
            </button>
          ))}
        </div>

        {/* Output stream */}
        <div className="flex-1 overflow-y-auto px-5 py-4 font-mono text-[12.5px] leading-relaxed space-y-3.5 bg-[#06090f]/60">
          {gitState.terminal.length === 0 ? (
            <div className="text-slate-500 text-xs py-6">
              Run <span className="text-slate-300">mygit init</span>,{' '}
              <span className="text-slate-300">mygit hash-object -w README.md</span>,{' '}
              <span className="text-slate-300">mygit write-tree</span>, or{' '}
              <span className="text-slate-300">help</span>.
            </div>
          ) : (
            gitState.terminal.map((entry) => (
              <div key={entry.id} className="space-y-1">
                <div className="flex items-start gap-2 text-slate-200">
                  <span className="text-sky-400 select-none shrink-0">repo $</span>
                  <span className="break-all">{entry.command}</span>
                </div>
                {entry.stdout && (
                  <pre className="pl-12 text-slate-300 whitespace-pre-wrap break-all font-mono text-[12px]">
                    {entry.stdout}
                  </pre>
                )}
                {entry.stderr && (
                  <pre className="pl-12 text-rose-400 whitespace-pre-wrap break-all font-mono text-[12px]">
                    {entry.stderr}
                  </pre>
                )}
              </div>
            ))
          )}
          <div ref={terminalEndRef} />
        </div>

        {/* Input bar */}
        <form
          onSubmit={handleSubmitCommand}
          className="flex items-center gap-2.5 px-5 py-3 border-t border-white/[0.08] bg-[#080c14]/90"
        >
          <span className="font-mono text-xs text-sky-400 select-none shrink-0">repo $</span>
          <input
            type="text"
            value={cmdInput}
            onChange={(e) => setCmdInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder='mygit hash-object -w README.md'
            aria-label="Git plumbing command input"
            className="flex-1 bg-transparent font-mono text-[13px] text-slate-100 placeholder:text-slate-600 focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-md transition-all duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
          >
            Run
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </form>
      </section>

      {/* Right: File Editor + Live .git/objects Inspector */}
      <section className="lg:col-span-5 glass-panel rounded-2xl flex flex-col min-h-[620px] max-h-[76vh] overflow-hidden">
        {/* Top Half: Working Tree File Editor */}
        <div className="flex flex-col border-b border-white/[0.08]">
          <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-b border-white/[0.06]">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-100">Working Tree</h2>
              <span className="text-xs text-slate-400 tabular-nums">{fileNames.length} files</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCreatingFile((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                New File
              </button>
              {activeFile && gitState.files[activeFile] !== undefined && (
                <button
                  type="button"
                  onClick={() => onRunCommand(`mygit hash-object -w ${activeFile}`)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-sky-300 hover:text-sky-200 bg-sky-500/10 hover:bg-sky-500/20 border border-sky-400/25 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Hash className="w-3 h-3" />
                  Hash &amp; Store
                </button>
              )}
            </div>
          </div>

          {creatingFile && (
            <form
              onSubmit={handleAddFile}
              className="flex items-center gap-2 px-5 py-2.5 border-b border-white/[0.06] bg-white/[0.02]"
            >
              <input
                type="text"
                value={newFilePath}
                onChange={(e) => setNewFilePath(e.target.value)}
                placeholder="src/store.py"
                autoFocus
                className="flex-1 bg-[#06090f]/80 border border-white/[0.1] rounded-md px-2.5 py-1 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/50"
              />
              <button
                type="submit"
                className="px-3 py-1 text-xs font-medium text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-md cursor-pointer"
              >
                Create
              </button>
            </form>
          )}

          {/* File tabs */}
          <div className="flex items-center gap-1 px-4 py-2 overflow-x-auto border-b border-white/[0.05] bg-white/[0.015]">
            {fileNames.map((name) => {
              const isActive = name === activeFile;
              return (
                <div key={name} className="inline-flex items-center shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveFile(name)}
                    className={`px-2.5 py-1 text-xs font-mono rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      isActive
                        ? 'bg-white/[0.12] text-white font-medium'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                    }`}
                  >
                    {name}
                  </button>
                </div>
              );
            })}
            {activeFile && fileNames.length > 1 && (
              <button
                type="button"
                onClick={() => onDeleteFile(activeFile)}
                title={`Delete ${activeFile}`}
                className="ml-auto p-1 text-slate-500 hover:text-rose-400 transition-colors shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <textarea
            value={gitState.files[activeFile] ?? ''}
            onChange={(e) => activeFile && onUpdateFile(activeFile, e.target.value)}
            rows={5}
            spellCheck={false}
            aria-label={`Edit ${activeFile}`}
            className="w-full px-5 py-3 bg-[#06090f]/55 font-mono text-[12px] leading-5 text-slate-200 resize-none focus:outline-none"
          />
        </div>

        {/* Bottom Half: .git/objects Live Inspector */}
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex items-center justify-between gap-2 px-5 py-3 border-b border-white/[0.06]">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-100 font-mono">.git/objects</h2>
            </div>
            <div className="flex items-center gap-0.5 p-0.5 bg-white/[0.05] border border-white/[0.08] rounded-lg">
              {(['parsed', 'raw', 'zlib'] as InspectMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setInspectMode(mode)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    inspectMode === mode
                      ? 'bg-white/[0.14] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mode === 'parsed' ? 'Parsed' : mode === 'raw' ? 'Raw Header' : 'Zlib Hex'}
                </button>
              ))}
            </div>
          </div>

          {/* Object list */}
          <div className="max-h-36 overflow-y-auto divide-y divide-white/[0.05] border-b border-white/[0.07]">
            {objectList.length === 0 ? (
              <div className="px-5 py-4 text-xs text-slate-500">
                No objects stored. Run <span className="font-mono text-slate-300">mygit write-tree</span> or{' '}
                <span className="font-mono text-slate-300">hash-object -w</span>.
              </div>
            ) : (
              objectList.map((obj) => {
                const isSelected = obj.hash === selectedObj?.hash;
                return (
                  <button
                    key={obj.hash}
                    type="button"
                    onClick={() => setSelectedHash(obj.hash)}
                    className={`w-full flex items-center justify-between gap-3 px-5 py-2 text-left transition-colors cursor-pointer ${
                      isSelected ? 'bg-sky-500/12' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 font-mono text-xs">
                      <span className={`w-12 shrink-0 ${typeTextColor(obj.type)}`}>{obj.type}</span>
                      <span className="text-slate-200 truncate">
                        {obj.hash.slice(0, 2)}/{obj.hash.slice(2, 12)}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                      {obj.rawBytes.length}B → {obj.compressedBytes.length}B
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* Selected object bytes/payload viewer */}
          <div className="flex-1 overflow-y-auto px-5 py-3 bg-[#06090f]/60 font-mono text-[11.5px]">
            {!selectedObj ? (
              <div className="text-slate-500 text-xs">Select an object above to inspect its header and zlib stream.</div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="truncate text-slate-300">{selectedObj.storagePath}</span>
                  <span className="tabular-nums">
                    header: <span className="text-sky-300">{selectedObj.header}</span> · zlib{' '}
                    {selectedObj.compressedBytes.length}B
                  </span>
                </div>

                {inspectMode === 'parsed' && (
                  <pre className="text-slate-200 whitespace-pre-wrap break-all leading-5">
                    {formatCatFilePretty(selectedObj)}
                  </pre>
                )}

                {inspectMode === 'raw' && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] text-slate-400">
                      Uncompressed object bytes before SHA-1 hashing ({selectedObj.rawBytes.length} bytes):
                    </div>
                    <pre className="text-amber-200/90 whitespace-pre-wrap break-all leading-5">
                      {formatRawEscaped(selectedObj.rawBytes)}
                    </pre>
                  </div>
                )}

                {inspectMode === 'zlib' && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] text-slate-400">
                      RFC 1950 zlib stream written to disk (header <span className="text-emerald-300">78 9c</span>, {selectedObj.compressedBytes.length} bytes):
                    </div>
                    <pre className="text-emerald-200/90 whitespace-pre overflow-x-auto leading-5">
                      {formatHexDump(selectedObj.compressedBytes, 12)}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
