import { useEffect, useRef, useState } from 'react';
import { Calculator, Check, Copy, Delete, Trash2, X } from 'lucide-react';

interface CalcHistoryItem {
  id: string;
  expr: string;
  result: string;
  value: number;
}

interface CalculatorPanelProps {
  open: boolean;
  onClose: () => void;
}

const HISTORY_KEY = 'sa_calc_history_v1';

function loadHistory(): CalcHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
  }
}

/**
 * Safe recursive-descent arithmetic evaluator (no eval / new Function).
 * Supports +, -, *, /, parentheses, decimals, and accounting percent:
 *   1000 + 18% => 1180
 *   1000 - 10% => 900
 *   1000 * 18% => 180
 *   18%        => 0.18
 */
function safeEvaluate(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/\s+/g, '');
  if (!cleaned) return null;
  if (!/^[0-9+\-*/().%]+$/.test(cleaned)) return null;

  let pos = 0;

  const peek = () => cleaned[pos];
  const consume = () => cleaned[pos++];

  function parseNumber(): { value: number; isPercent: boolean } {
    let start = pos;
    let hasDot = false;
    while (pos < cleaned.length) {
      const ch = cleaned[pos];
      if (ch >= '0' && ch <= '9') {
        pos++;
      } else if (ch === '.' && !hasDot) {
        hasDot = true;
        pos++;
      } else {
        break;
      }
    }
    if (pos === start) throw new Error('Expected number');
    const num = Number(cleaned.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error('Invalid number');
    let isPercent = false;
    if (peek() === '%') {
      consume();
      isPercent = true;
    }
    return { value: num, isPercent };
  }

  function parsePrimary(): { value: number; isPercent: boolean } {
    if (peek() === '+') {
      consume();
      return parsePrimary();
    }
    if (peek() === '-') {
      consume();
      const inner = parsePrimary();
      return { value: -inner.value, isPercent: inner.isPercent };
    }
    if (peek() === '(') {
      consume();
      const val = parseExpression();
      if (peek() !== ')') throw new Error('Unclosed parenthesis');
      consume();
      let isPercent = false;
      if (peek() === '%') {
        consume();
        isPercent = true;
      }
      return { value: val, isPercent };
    }
    return parseNumber();
  }

  function parseTerm(): number {
    const first = parsePrimary();
    let left = first.isPercent ? first.value / 100 : first.value;
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const rightNode = parsePrimary();
      const right = rightNode.isPercent ? rightNode.value / 100 : rightNode.value;
      if (op === '*') {
        left = left * right;
      } else {
        if (right === 0) throw new Error('Division by zero');
        left = left / right;
      }
    }
    return left;
  }

  function parseExpression(): number {
    let left = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      // Peek whether right term is a standalone percent like "+18%"
      const savedPos = pos;
      const rightNode = parsePrimary();
      const nextCh = peek();
      if (rightNode.isPercent && nextCh !== '*' && nextCh !== '/') {
        const delta = (left * rightNode.value) / 100;
        left = op === '+' ? left + delta : left - delta;
      } else {
        pos = savedPos;
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
    }
    return left;
  }

  try {
    const result = parseExpression();
    if (pos !== cleaned.length || !Number.isFinite(result)) return null;
    return Math.round(result * 1e6) / 1e6;
  } catch {
    return null;
  }
}

function formatCalcResult(val: number): string {
  const isInt = Math.abs(val - Math.round(val)) < 1e-9;
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: isInt ? 0 : 2,
    maximumFractionDigits: 4,
  });
}

export function CalculatorPanel({ open, onClose }: CalculatorPanelProps) {
  const [expr, setExpr] = useState('');
  const [lastResult, setLastResult] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState('');
  const [history, setHistory] = useState<CalcHistoryItem[]>(loadHistory);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const tapeEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 30)));
    } catch {
      // ignore storage errors
    }
    tapeEndRef.current?.scrollIntoView({ block: 'end' });
  }, [history]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const commitCalculation = (customExpr?: string) => {
    const source = (customExpr ?? expr).trim();
    if (!source) return;
    const val = safeEvaluate(source);
    if (val === null) {
      setErrorMsg('Invalid expression');
      return;
    }
    const formatted = formatCalcResult(val);
    setErrorMsg('');
    setLastResult(formatted);
    setHistory((prev) => [
      ...prev.slice(-29),
      { id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, expr: source, result: formatted, value: val },
    ]);
    setExpr(String(val));
    inputRef.current?.focus();
  };

  const applyGstAdd = (rate: number) => {
    const base = safeEvaluate(expr || lastResult || '');
    if (base === null) {
      setErrorMsg('Enter amount first');
      return;
    }
    commitCalculation(`${base}+${rate}%`);
  };

  const applyGstReverse = (rate: number) => {
    const gross = safeEvaluate(expr || lastResult || '');
    if (gross === null) {
      setErrorMsg('Enter gross amount first');
      return;
    }
    const divisor = 1 + rate / 100;
    const base = Math.round((gross / divisor) * 100) / 100;
    const formatted = formatCalcResult(base);
    setErrorMsg('');
    setLastResult(formatted);
    setHistory((prev) => [
      ...prev.slice(-29),
      {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        expr: `${formatCalcResult(gross)} Excl ${rate}% GST`,
        result: formatted,
        value: base,
      },
    ]);
    setExpr(String(base));
    inputRef.current?.focus();
  };

  const appendToken = (tok: string) => {
    setErrorMsg('');
    setExpr((prev) => prev + tok);
    inputRef.current?.focus();
  };

  const handleCopy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text.replace(/,/g, ''));
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1200);
    } catch {
      // ignore clipboard errors
    }
  };

  const livePreview = expr.trim() ? safeEvaluate(expr) : null;

  return (
    <div
      className="fixed bottom-9 right-3 z-[65] w-[340px] max-w-[calc(100vw-24px)] rounded-[4px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-2xl overflow-hidden flex flex-col no-print"
      role="dialog"
      aria-label="Accounting Calculator"
    >
      {/* Header */}
      <div className="bg-[var(--sa-navy)] text-white px-3 py-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Calculator className="w-4 h-4 shrink-0 text-[#5eead4]" />
          <div className="leading-tight min-w-0">
            <div className="text-[12.5px] font-bold tracking-tight truncate">
              Calculator
            </div>
            <div className="text-[10px] text-white/75 font-mono">Alt+N / Ctrl+N · Esc Close</div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => setHistory([])}
              className="p-1 rounded-[2px] hover:bg-white/15 text-white/80 hover:text-white cursor-pointer"
              title="Clear history tape"
              aria-label="Clear history"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[2px] hover:bg-white/15 text-white/85 hover:text-white cursor-pointer"
            title="Close (Esc)"
            aria-label="Close calculator"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Tape History */}
      <div className="max-h-36 min-h-[76px] overflow-y-auto px-2.5 py-2 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] space-y-1">
        {history.length === 0 ? (
          <div className="text-[11px] text-[var(--sa-muted)] text-center py-4 font-mono">
            Type e.g. 2500*4+18% and press Enter
          </div>
        ) : (
          history.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2 px-2 py-1 rounded-[2px] hover:bg-[var(--sa-surface)] border border-transparent hover:border-[var(--sa-border)] group"
            >
              <button
                type="button"
                onClick={() => {
                  setExpr(String(item.value));
                  setErrorMsg('');
                  inputRef.current?.focus();
                }}
                className="min-w-0 flex-1 text-left cursor-pointer"
                title="Click to reuse this result"
              >
                <div className="text-[10.5px] font-mono text-[var(--sa-muted)] truncate">
                  {item.expr}
                </div>
                <div className="text-[13px] font-mono font-bold text-[var(--sa-text)] tabular-nums">
                  = {item.result}
                </div>
              </button>
              <button
                type="button"
                onClick={() => void handleCopy(item.result, item.id)}
                className="p-1 rounded-[2px] text-[var(--sa-muted)] hover:text-[var(--sa-text)] opacity-70 group-hover:opacity-100 cursor-pointer shrink-0"
                title="Copy result"
              >
                {copiedId === item.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          ))
        )}
        <div ref={tapeEndRef} />
      </div>

      {/* Expression Input + Live Preview */}
      <div className="px-2.5 pt-2.5 pb-2 bg-[var(--sa-surface)] space-y-1">
        <div className="flex items-center gap-1.5">
          <input
            ref={inputRef}
            type="text"
            value={expr}
            onChange={(e) => {
              setExpr(e.target.value);
              setErrorMsg('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitCalculation();
              }
            }}
            placeholder="0"
            className="sa-input w-full text-right font-mono text-[15px] font-bold py-1.5 px-2.5"
          />
          <button
            type="button"
            onClick={() => void handleCopy(lastResult || (livePreview !== null ? formatCalcResult(livePreview) : expr), 'main')}
            className="sa-btn px-2 py-2 shrink-0"
            title="Copy current value"
          >
            {copiedId === 'main' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
        <div className="flex items-center justify-between text-[11px] font-mono min-h-[16px] px-0.5">
          <span className="text-red-600 dark:text-red-400">{errorMsg}</span>
          {!errorMsg && livePreview !== null && (
            <span className="text-[var(--sa-navy)] dark:text-[var(--sa-primary)] font-semibold tabular-nums">
              = {formatCalcResult(livePreview)}
            </span>
          )}
        </div>
      </div>

      {/* Quick GST Strip */}
      <div className="px-2.5 pb-2 grid grid-cols-6 gap-1">
        {[5, 12, 18, 28].map((r) => (
          <button
            key={`add_${r}`}
            type="button"
            onClick={() => applyGstAdd(r)}
            className="py-1 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] hover:bg-[var(--sa-surface-hover)] text-[10.5px] font-mono font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-primary)] cursor-pointer"
            title={`Add ${r}% GST`}
          >
            +{r}%
          </button>
        ))}
        <button
          type="button"
          onClick={() => applyGstReverse(12)}
          className="py-1 rounded-[2px] border border-[var(--sa-border-strong)] bg-amber-50 dark:bg-amber-950/30 hover:opacity-85 text-[10px] font-mono font-semibold text-amber-800 dark:text-amber-300 cursor-pointer"
          title="Reverse calculate base amount excluding 12% GST"
        >
          Ex12
        </button>
        <button
          type="button"
          onClick={() => applyGstReverse(18)}
          className="py-1 rounded-[2px] border border-[var(--sa-border-strong)] bg-amber-50 dark:bg-amber-950/30 hover:opacity-85 text-[10px] font-mono font-semibold text-amber-800 dark:text-amber-300 cursor-pointer"
          title="Reverse calculate base amount excluding 18% GST"
        >
          Ex18
        </button>
      </div>

      {/* Keypad */}
      <div className="px-2.5 pb-2.5 grid grid-cols-4 gap-1.5">
        <button type="button" onClick={() => { setExpr(''); setErrorMsg(''); inputRef.current?.focus(); }} className="sa-btn py-1.5 font-mono font-bold text-red-700 dark:text-red-300">
          C
        </button>
        <button type="button" onClick={() => appendToken('%')} className="sa-btn py-1.5 font-mono font-bold">
          %
        </button>
        <button
          type="button"
          onClick={() => {
            setExpr((prev) => prev.slice(0, -1));
            setErrorMsg('');
            inputRef.current?.focus();
          }}
          className="sa-btn py-1.5 inline-flex items-center justify-center"
          aria-label="Backspace"
        >
          <Delete className="w-3.5 h-3.5" />
        </button>
        <button type="button" onClick={() => appendToken('/')} className="sa-btn py-1.5 font-mono font-bold text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">
          ÷
        </button>

        {['7', '8', '9'].map((d) => (
          <button key={d} type="button" onClick={() => appendToken(d)} className="sa-btn py-1.5 font-mono font-bold text-[13.5px]">
            {d}
          </button>
        ))}
        <button type="button" onClick={() => appendToken('*')} className="sa-btn py-1.5 font-mono font-bold text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">
          ×
        </button>

        {['4', '5', '6'].map((d) => (
          <button key={d} type="button" onClick={() => appendToken(d)} className="sa-btn py-1.5 font-mono font-bold text-[13.5px]">
            {d}
          </button>
        ))}
        <button type="button" onClick={() => appendToken('-')} className="sa-btn py-1.5 font-mono font-bold text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">
          −
        </button>

        {['1', '2', '3'].map((d) => (
          <button key={d} type="button" onClick={() => appendToken(d)} className="sa-btn py-1.5 font-mono font-bold text-[13.5px]">
            {d}
          </button>
        ))}
        <button type="button" onClick={() => appendToken('+')} className="sa-btn py-1.5 font-mono font-bold text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">
          +
        </button>

        <button type="button" onClick={() => appendToken('00')} className="sa-btn py-1.5 font-mono font-semibold text-[12.5px]">
          00
        </button>
        <button type="button" onClick={() => appendToken('0')} className="sa-btn py-1.5 font-mono font-bold text-[13.5px]">
          0
        </button>
        <button type="button" onClick={() => appendToken('.')} className="sa-btn py-1.5 font-mono font-bold text-[13.5px]">
          .
        </button>
        <button
          type="button"
          onClick={() => commitCalculation()}
          className="py-1.5 rounded-[3px] bg-[var(--sa-navy)] hover:opacity-90 text-white font-mono font-bold text-[14px] cursor-pointer"
        >
          =
        </button>
      </div>
    </div>
  );
}
