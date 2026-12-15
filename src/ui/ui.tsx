import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

// ---------- toasts ----------

interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'warn';
}
const ToastCtx = createContext<(text: string, kind?: Toast['kind']) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const show = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = next.current++;
    setToasts((t) => [...t.filter((x) => x.text !== text), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2800);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

// ---------- controls ----------

export function Switch(props: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="switch">
      <span className="text">
        {props.label}
        {props.hint && <span className="hint">{props.hint}</span>}
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-label={props.label}
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
    </label>
  );
}

/** Number input that lets the field be empty while typing, and reports numbers. */
export function NumberInput(props: {
  value: number | null;
  /** Return false to reject the value (the field then shows the current value again). */
  onChange: (v: number | null) => void | boolean | null | number;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  id?: string;
  className?: string;
  autoFocus?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  inputRef?: React.Ref<HTMLInputElement>;
  'aria-label'?: string;
}) {
  const [text, setText] = useState(props.value == null ? '' : String(props.value));
  const last = useRef(props.value);
  // Layout effect so the text is updated before anything focuses and selects it.
  useLayoutEffect(() => {
    if (props.value !== last.current) {
      last.current = props.value;
      setText(props.value == null ? '' : String(props.value));
    }
  }, [props.value]);
  const revert = () => {
    last.current = props.value;
    setText(props.value == null ? '' : String(props.value));
  };
  return (
    <input
      ref={props.inputRef}
      onBlur={() => last.current !== props.value && revert()}
      id={props.id}
      className={props.className}
      type="text"
      // Phones' number pads have no minus key, so fields that take negatives get the full keyboard.
      inputMode={props.min != null && props.min < 0 ? 'text' : props.integer ? 'numeric' : 'decimal'}
      value={text}
      placeholder={props.placeholder}
      autoFocus={props.autoFocus}
      aria-label={props['aria-label']}
      onKeyDown={props.onKeyDown}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        // Negative numbers only where a minimum below zero is allowed (e.g. a markup "discount").
        const negative = props.min != null && props.min < 0 && e.target.value.trim().startsWith('-');
        const raw = (negative ? '-' : '') + e.target.value.replace(/[^\d.]/g, '');
        setText(raw);
        if (raw === '' || raw === '.' || raw === '-' || raw === '-.') {
          last.current = null;
          props.onChange(null);
          return;
        }
        const parsed = props.integer ? parseInt(raw, 10) : parseFloat(raw);
        if (!Number.isFinite(parsed)) return;
        let n = parsed;
        if (props.max != null && n > props.max) n = props.max;
        if (props.min != null && n < props.min) n = props.min;
        if (n !== parsed) setText(String(n));
        last.current = n;
        if (props.onChange(n) === false) revert();
      }}
    />
  );
}

export function Sheet(props: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
  useEscape(props.onClose);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="sheet" role="dialog" aria-label={props.title}>
        <div className="sheet-head">
          <h2>{props.title}</h2>
          {props.actions}
          <button className="btn small" onClick={props.onClose}>
            Done
          </button>
        </div>
        {props.children}
      </div>
    </div>
  );
}

export function Modal(props: { title: string; onClose: () => void; children: ReactNode }) {
  useEscape(props.onClose);
  return (
    <div className="modal-wrap" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal" role="dialog" aria-label={props.title}>
        <h2>{props.title}</h2>
        {props.children}
      </div>
    </div>
  );
}

function useEscape(fn: () => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && fn();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [fn]);
}

export function timeAgo(iso: string | null): string {
  if (!iso) return 'never';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/** A "⋯" button that opens a short list of actions, so risky ones aren't one tap away. */
export function MoreMenu(props: { label: string; items: { label: string; onClick: () => void; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('touchstart', close);
    };
  }, [open]);
  if (!props.items.length) return null;
  return (
    <div className="more" ref={ref}>
      <button className="btn ghost icon more-btn" aria-label={props.label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        ⋯
      </button>
      {open && (
        <div className="more-menu" role="menu">
          {props.items.map((it) => (
            <button
              key={it.label}
              role="menuitem"
              className={it.danger ? 'danger' : ''}
              onClick={() => {
                setOpen(false);
                it.onClick();
              }}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** "Are you sure?" before anything that removes or deletes. */
export function Confirm(props: { title: string; children: ReactNode; confirmLabel: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal title={props.title} onClose={props.onClose}>
      <div className="small">{props.children}</div>
      <div className="actions">
        <button className="btn" onClick={props.onClose}>
          Cancel
        </button>
        <button className="btn primary danger-fill" onClick={props.onConfirm}>
          {props.confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
