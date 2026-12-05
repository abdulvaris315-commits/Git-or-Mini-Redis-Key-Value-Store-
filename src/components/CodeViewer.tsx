import { useState, useMemo } from 'react';
import { Check, Copy, Download } from 'lucide-react';

interface CodeViewerProps {
  filename: string;
  subtitle: string;
  stdlibModules: string[];
  code: string;
}

const PY_KEYWORDS = new Set([
  'import', 'from', 'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while',
  'in', 'not', 'and', 'or', 'is', 'None', 'True', 'False', 'try', 'except', 'finally',
  'with', 'as', 'raise', 'break', 'continue', 'pass', 'del', 'lambda', 'yield',
]);

const PY_BUILTINS = new Set([
  'len', 'int', 'str', 'bytes', 'list', 'dict', 'tuple', 'open', 'print', 'sorted',
  'range', 'enumerate', 'sum', 'max', 'min', 'ValueError', 'FileNotFoundError',
]);

function highlightPythonLine(line: string) {
  const parts: Array<{ text: string; className: string }> = [];
  let i = 0;

  while (i < line.length) {
    if (line[i] === '#') {
      parts.push({ text: line.slice(i), className: 'text-slate-500 italic' });
      break;
    }

    if (
      (line[i] === '"' || line[i] === "'") ||
      ((line[i] === 'f' || line[i] === 'b' || line[i] === 'r') &&
        (line[i + 1] === '"' || line[i + 1] === "'"))
    ) {
      let start = i;
      if (line[i] === 'f' || line[i] === 'b' || line[i] === 'r') i++;
      const quote = line[i];
      const isTriple = line.slice(i, i + 3) === quote.repeat(3);
      i += isTriple ? 3 : 1;
      while (i < line.length) {
        if (line[i] === '\\') {
          i += 2;
          continue;
        }
        if (isTriple && line.slice(i, i + 3) === quote.repeat(3)) {
          i += 3;
          break;
        }
        if (!isTriple && line[i] === quote) {
          i += 1;
          break;
        }
        i++;
      }
      parts.push({ text: line.slice(start, i), className: 'text-emerald-300' });
      continue;
    }

    if (/[A-Za-z_]/.test(line[i])) {
      const start = i;
      while (i < line.length && /[A-Za-z0-9_]/.test(line[i])) i++;
      const word = line.slice(start, i);
      if (PY_KEYWORDS.has(word)) {
        parts.push({ text: word, className: 'text-sky-300 font-medium' });
      } else if (PY_BUILTINS.has(word)) {
        parts.push({ text: word, className: 'text-amber-300' });
      } else {
        parts.push({ text: word, className: 'text-slate-200' });
      }
      continue;
    }

    if (/[0-9]/.test(line[i])) {
      const start = i;
      while (i < line.length && /[0-9._]/.test(line[i])) i++;
      parts.push({ text: line.slice(start, i), className: 'text-indigo-300' });
      continue;
    }

    const start = i;
    i++;
    while (i < line.length && !/[A-Za-z0-9_#"']/.test(line[i])) i++;
    parts.push({ text: line.slice(start, i), className: 'text-slate-400' });
  }

  return parts;
}

export function CodeViewer({ filename, subtitle, stdlibModules, code }: CodeViewerProps) {
  const [copied, setCopied] = useState(false);
  const lines = useMemo(() => code.split('\n'), [code]);
  const byteSize = useMemo(() => new TextEncoder().encode(code).length, [code]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = code;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([code], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="glass-panel rounded-2xl overflow-hidden flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-white/[0.08]">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <h2 className="text-base font-semibold text-slate-100 font-mono">{filename}</h2>
            <span className="text-xs text-slate-400 tabular-nums">
              {lines.length} lines · {(byteSize / 1024).toFixed(1)} KB
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {subtitle} · stdlib only: <span className="font-mono text-slate-300">{stdlibModules.join(', ')}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] rounded-lg transition-all duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
            {copied ? 'Copied' : 'Copy Code'}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-all duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download {filename}
          </button>
        </div>
      </div>

      <div className="overflow-auto max-h-[68vh] bg-[#06090f]/75 font-mono text-[12.5px] leading-6">
        <table className="w-full border-collapse">
          <tbody>
            {lines.map((line, idx) => (
              <tr key={idx} className="hover:bg-white/[0.025]">
                <td className="select-none text-right pr-4 pl-4 py-0 text-slate-600 w-12 align-top tabular-nums border-r border-white/[0.05]">
                  {idx + 1}
                </td>
                <td className="pl-4 pr-6 py-0 whitespace-pre">
                  {line.length === 0
                    ? ' '
                    : highlightPythonLine(line).map((tok, tIdx) => (
                        <span key={tIdx} className={tok.className}>
                          {tok.text}
                        </span>
                      ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
