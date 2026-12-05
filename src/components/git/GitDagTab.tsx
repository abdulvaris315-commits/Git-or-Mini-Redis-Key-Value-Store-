import { useState, useMemo } from 'react';
import { Copy, Check, GitCommitHorizontal, FolderTree, FileCode2 } from 'lucide-react';
import {
  GitState,
  GitObject,
  buildAsciiVisualDag,
  formatCatFilePretty,
  formatRawEscaped,
} from '../../engine/gitEngine';

interface GitDagTabProps {
  gitState: GitState;
}

interface DagNode {
  id: string;
  obj: GitObject;
  label: string;
  subtitle: string;
  col: number;
  row: number;
  x: number;
  y: number;
}

interface DagEdge {
  id: string;
  from: string;
  to: string;
  kind: 'parent' | 'tree' | 'entry';
  label?: string;
}

const NODE_W = 196;
const NODE_H = 68;
const COL_X = [36, 304, 572];
const ROW_STEP = 92;

export function GitDagTab({ gitState }: GitDagTabProps) {
  const [copiedAscii, setCopiedAscii] = useState(false);
  const [showRawHeader, setShowRawHeader] = useState(false);

  const asciiDag = useMemo(() => buildAsciiVisualDag(gitState), [gitState]);

  const { nodes, edges, canvasWidth, canvasHeight } = useMemo(() => {
    const allObjs = Object.values(gitState.objects);
    const commits = allObjs
      .filter((o) => o.type === 'commit')
      .sort((a, b) => b.createdAt - a.createdAt);
    const trees = allObjs
      .filter((o) => o.type === 'tree')
      .sort((a, b) => b.createdAt - a.createdAt);
    const blobs = allObjs
      .filter((o) => o.type === 'blob')
      .sort((a, b) => b.createdAt - a.createdAt);

    // Map each object hash to a friendly filename when referenced by a tree
    const nameMap = new Map<string, string>();
    for (const t of trees) {
      t.treeEntries?.forEach((entry) => {
        if (!nameMap.has(entry.hash)) {
          nameMap.set(entry.hash, entry.name);
        }
      });
    }

    const builtNodes: DagNode[] = [];
    const builtEdges: DagEdge[] = [];
    const nodeIndex = new Map<string, DagNode>();

    commits.forEach((c, idx) => {
      const isHead = gitState.headCommit === c.hash;
      const msg = c.commitMeta?.message ?? 'commit';
      const node: DagNode = {
        id: c.hash,
        obj: c,
        label: msg.length > 22 ? `${msg.slice(0, 21)}…` : msg,
        subtitle: isHead ? `HEAD · ${c.hash.slice(0, 7)}` : c.hash.slice(0, 7),
        col: 0,
        row: idx,
        x: COL_X[0],
        y: 44 + idx * ROW_STEP,
      };
      builtNodes.push(node);
      nodeIndex.set(c.hash, node);
    });

    trees.forEach((t, idx) => {
      const folderName = nameMap.get(t.hash) ?? 'root tree';
      const node: DagNode = {
        id: t.hash,
        obj: t,
        label: folderName,
        subtitle: `${t.hash.slice(0, 7)} · ${t.treeEntries?.length ?? 0} entries`,
        col: 1,
        row: idx,
        x: COL_X[1],
        y: 44 + idx * ROW_STEP,
      };
      builtNodes.push(node);
      nodeIndex.set(t.hash, node);
    });

    blobs.forEach((b, idx) => {
      const fileName = nameMap.get(b.hash) ?? 'loose blob';
      const node: DagNode = {
        id: b.hash,
        obj: b,
        label: fileName,
        subtitle: `${b.hash.slice(0, 7)} · ${b.size}B`,
        col: 2,
        row: idx,
        x: COL_X[2],
        y: 44 + idx * ROW_STEP,
      };
      builtNodes.push(node);
      nodeIndex.set(b.hash, node);
    });

    for (const c of commits) {
      if (c.commitMeta?.tree && nodeIndex.has(c.commitMeta.tree)) {
        builtEdges.push({
          id: `${c.hash}-tree-${c.commitMeta.tree}`,
          from: c.hash,
          to: c.commitMeta.tree,
          kind: 'tree',
        });
      }
      for (const p of c.commitMeta?.parents ?? []) {
        if (nodeIndex.has(p)) {
          builtEdges.push({
            id: `${c.hash}-parent-${p}`,
            from: c.hash,
            to: p,
            kind: 'parent',
          });
        }
      }
    }

    for (const t of trees) {
      for (const entry of t.treeEntries ?? []) {
        if (nodeIndex.has(entry.hash)) {
          builtEdges.push({
            id: `${t.hash}-entry-${entry.hash}-${entry.name}`,
            from: t.hash,
            to: entry.hash,
            kind: 'entry',
            label: entry.name,
          });
        }
      }
    }

    const maxRows = Math.max(commits.length, trees.length, blobs.length, 1);
    return {
      nodes: builtNodes,
      edges: builtEdges,
      canvasWidth: COL_X[2] + NODE_W + 44,
      canvasHeight: Math.max(320, 76 + maxRows * ROW_STEP),
    };
  }, [gitState.objects, gitState.headCommit]);

  const [selectedId, setSelectedId] = useState<string | null>(nodes[0]?.id ?? null);
  const activeSelectedId = selectedId && gitState.objects[selectedId] ? selectedId : nodes[0]?.id ?? null;
  const selectedObj = activeSelectedId ? gitState.objects[activeSelectedId] : null;

  const connectedSet = useMemo(() => {
    const set = new Set<string>();
    if (!activeSelectedId) return set;
    set.add(activeSelectedId);
    for (const e of edges) {
      if (e.from === activeSelectedId) set.add(e.to);
      if (e.to === activeSelectedId) set.add(e.from);
    }
    return set;
  }, [activeSelectedId, edges]);

  const nodeLookup = useMemo(() => {
    const map = new Map<string, DagNode>();
    nodes.forEach((n) => map.set(n.id, n));
    return map;
  }, [nodes]);

  const handleCopyAscii = async () => {
    try {
      await navigator.clipboard.writeText(asciiDag);
      setCopiedAscii(true);
      setTimeout(() => setCopiedAscii(false), 1600);
    } catch {
      setCopiedAscii(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: CLI --visual-dag ASCII Output */}
        <section className="xl:col-span-5 glass-panel rounded-2xl flex flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.08]">
            <div>
              <h2 className="text-sm font-semibold text-slate-100 font-mono">mygit --visual-dag</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Synchronized ASCII commit, tree, and blob graph
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyAscii}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] rounded-md transition-colors cursor-pointer"
            >
              {copiedAscii ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedAscii ? 'Copied' : 'Copy ASCII'}
            </button>
          </div>
          <pre className="flex-1 overflow-auto px-5 py-4 bg-[#06090f]/65 font-mono text-[12px] leading-6 text-slate-200 whitespace-pre">
            {asciiDag}
          </pre>
        </section>

        {/* Right: Interactive Frosted Node Graph */}
        <section className="xl:col-span-7 glass-panel rounded-2xl flex flex-col overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.08]">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Interactive Object DAG</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Click any node to highlight edges and inspect decompressed payload
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-400 font-mono">
              <span className="text-sky-300">Commit</span>
              <span aria-hidden="true">→</span>
              <span className="text-amber-300">Tree</span>
              <span aria-hidden="true">→</span>
              <span className="text-emerald-300">Blob</span>
            </div>
          </div>

          <div className="flex-1 overflow-auto bg-[#06090f]/55 p-3">
            {nodes.length === 0 ? (
              <div className="h-72 flex items-center justify-center text-xs text-slate-500">
                No Git objects yet. Initialize the repository and run write-tree or commit-tree.
              </div>
            ) : (
              <div
                className="relative"
                style={{ width: canvasWidth, height: canvasHeight }}
              >
                {/* Column Headers */}
                <div
                  className="absolute top-2 font-mono text-[11px] text-slate-500"
                  style={{ left: COL_X[0] }}
                >
                  Commits
                </div>
                <div
                  className="absolute top-2 font-mono text-[11px] text-slate-500"
                  style={{ left: COL_X[1] }}
                >
                  Trees
                </div>
                <div
                  className="absolute top-2 font-mono text-[11px] text-slate-500"
                  style={{ left: COL_X[2] }}
                >
                  Blobs
                </div>

                {/* SVG Edges */}
                <svg
                  width={canvasWidth}
                  height={canvasHeight}
                  className="absolute inset-0 pointer-events-none"
                >
                  {edges.map((edge) => {
                    const src = nodeLookup.get(edge.from);
                    const dst = nodeLookup.get(edge.to);
                    if (!src || !dst) return null;

                    const isHighlighted =
                      edge.from === activeSelectedId || edge.to === activeSelectedId;

                    let d = '';
                    if (edge.kind === 'parent') {
                      // Vertical curved arc on left side of commit column
                      const x1 = src.x + 18;
                      const y1 = src.y + NODE_H;
                      const x2 = dst.x + 18;
                      const y2 = dst.y;
                      d = `M ${x1} ${y1} C ${x1 - 24} ${(y1 + y2) / 2}, ${x2 - 24} ${(y1 + y2) / 2}, ${x2} ${y2}`;
                    } else if (src.col === dst.col) {
                      // Subtree -> Tree within same column
                      const x1 = src.x + NODE_W;
                      const y1 = src.y + NODE_H / 2;
                      const x2 = dst.x + NODE_W;
                      const y2 = dst.y + NODE_H / 2;
                      d = `M ${x1} ${y1} C ${x1 + 36} ${y1}, ${x2 + 36} ${y2}, ${x2} ${y2}`;
                    } else {
                      const x1 = src.x + NODE_W;
                      const y1 = src.y + NODE_H / 2;
                      const x2 = dst.x;
                      const y2 = dst.y + NODE_H / 2;
                      const midX = (x1 + x2) / 2;
                      d = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
                    }

                    const stroke = isHighlighted
                      ? edge.kind === 'parent'
                        ? '#38bdf8'
                        : edge.kind === 'tree'
                          ? '#fbbf24'
                          : '#34d399'
                      : 'rgba(148, 163, 184, 0.22)';

                    return (
                      <path
                        key={edge.id}
                        d={d}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={isHighlighted ? 2 : 1.25}
                        strokeDasharray={edge.kind === 'parent' ? '4 3' : undefined}
                      />
                    );
                  })}
                </svg>

                {/* Frosted Interactive Nodes */}
                {nodes.map((node) => {
                  const isSelected = node.id === activeSelectedId;
                  const isRelated = connectedSet.has(node.id);

                  const accentRing =
                    node.obj.type === 'commit'
                      ? isSelected
                        ? 'border-sky-400/70 bg-sky-500/15'
                        : 'border-white/[0.1] hover:border-sky-400/40 bg-[#101725]/85'
                      : node.obj.type === 'tree'
                        ? isSelected
                          ? 'border-amber-400/70 bg-amber-500/15'
                          : 'border-white/[0.1] hover:border-amber-400/40 bg-[#101725]/85'
                        : isSelected
                          ? 'border-emerald-400/70 bg-emerald-500/15'
                          : 'border-white/[0.1] hover:border-emerald-400/40 bg-[#101725]/85';

                  return (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => setSelectedId(node.id)}
                      style={{
                        left: node.x,
                        top: node.y,
                        width: NODE_W,
                        height: NODE_H,
                      }}
                      className={`absolute rounded-xl border px-3 py-2 text-left transition-all duration-150 backdrop-blur-md cursor-pointer ${accentRing} ${
                        isRelated ? 'opacity-100' : 'opacity-45 hover:opacity-90'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        {node.obj.type === 'commit' && (
                          <GitCommitHorizontal className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                        )}
                        {node.obj.type === 'tree' && (
                          <FolderTree className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        )}
                        {node.obj.type === 'blob' && (
                          <FileCode2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        )}
                        <span className="text-xs font-medium text-slate-100 truncate">
                          {node.label}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-400 mt-1.5 truncate tabular-nums">
                        {node.subtitle}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Decompressed Object Payload Inspector */}
      {selectedObj && (
        <section className="glass-panel rounded-2xl overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.08]">
            <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
              <span
                className={
                  selectedObj.type === 'commit'
                    ? 'text-sky-300 font-semibold'
                    : selectedObj.type === 'tree'
                      ? 'text-amber-300 font-semibold'
                      : 'text-emerald-300 font-semibold'
                }
              >
                {selectedObj.type}
              </span>
              <span className="text-slate-200 break-all">{selectedObj.hash}</span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-400 tabular-nums">
                {selectedObj.size}B payload / {selectedObj.compressedBytes.length}B zlib
              </span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-400">{selectedObj.storagePath}</span>
            </div>

            <button
              type="button"
              onClick={() => setShowRawHeader((v) => !v)}
              className="px-3 py-1 text-xs font-medium text-slate-300 hover:text-white bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              {showRawHeader ? 'Show Decompressed Payload' : 'Show Raw Header Bytes'}
            </button>
          </div>
          <pre className="px-5 py-4 bg-[#06090f]/65 font-mono text-[12px] leading-6 text-slate-200 overflow-x-auto whitespace-pre-wrap break-all">
            {showRawHeader ? formatRawEscaped(selectedObj.rawBytes) : formatCatFilePretty(selectedObj)}
          </pre>
        </section>
      )}
    </div>
  );
}
