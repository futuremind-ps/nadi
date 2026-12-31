import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { STATUS_LABEL } from './api';

interface Toast { id: number; text: string; kind: 'ok' | 'err' }
const ToastCtx = createContext<(text: string, kind?: 'ok' | 'err') => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: 'ok' | 'err' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

export const Spinner = () => <div className="state"><div className="spinner" />جارٍ التحميل…</div>;
export const Empty = ({ text }: { text: string }) => <div className="state empty">{text}</div>;
export const ErrorState = ({ text, retry }: { text: string; retry?: () => void }) => (
  <div className="state error">{text}{retry && <button className="btn ghost" onClick={retry}>إعادة المحاولة</button>}</div>
);

export function Badge({ status }: { status?: string }) {
  if (!status) return <span className="badge muted">بدون اشتراك</span>;
  const tone = ['active', 'booked', 'attended', 'paid'].includes(status) ? 'lime'
    : ['grace', 'waitlist', 'partial', 'due'].includes(status) ? 'amber'
    : ['frozen', 'scheduled'].includes(status) ? 'blue'
    : ['expired', 'cancelled', 'no_show', 'overdue'].includes(status) ? 'red' : 'muted';
  return <span className={`badge ${tone}`}>{STATUS_LABEL[status] ?? status}</span>;
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return <div className="stat"><div className="stat-label">{label}</div><div className="stat-value">{value}</div>{hint && <div className="stat-hint">{hint}</div>}</div>;
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="modal-head"><h3>{title}</h3><button className="icon-btn" onClick={onClose} aria-label="إغلاق">✕</button></div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}
