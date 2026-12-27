import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  X,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  AlertTriangle,
  LoaderCircle,
  Sparkles,
} from 'lucide-react';
import type { AmfClient, Bootstrap, Command, Role, Session, AppConfig } from '@amf/contracts';
export const uid = () => crypto.randomUUID();
export const dateText = (date: string, short = false) =>
  new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', {
    weekday: short ? 'short' : 'long',
    day: 'numeric',
    month: short ? 'short' : 'long',
    year: short ? undefined : 'numeric',
    timeZone: 'Europe/London',
  });
export const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
export const money = (pence: number) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(pence / 100);
export const display = (s: string) => s.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
export const initials = (name: string) =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0])
    .join('');
export interface PlanNavigation {
  groupId?: string;
  academicYear?: string;
  planId?: string;
  plannedDate?: string;
  period?: number;
  sessionId?: string;
  itemId?: string;
}
export interface ViewProps {
  data: Bootstrap;
  config: AppConfig;
  role: Role;
  client: AmfClient;
  session: Session | null;
  setSessionId: (id: string) => void;
  refresh: () => Promise<void>;
  commit: (command: Command, success?: string) => Promise<boolean>;
  busy: boolean;
  actionError?: string;
  clearActionError?: () => void;
  open: (
    title: string,
    body: React.ReactNode,
    description?: string,
    isCurrent?: (data: Bootstrap, role: Role) => boolean,
  ) => void;
  close: () => void;
  navigate: (view: string) => void;
  openCurriculum?: (intent: PlanNavigation) => void;
}
export function Button({
  children,
  variant = 'secondary',
  small = false,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  small?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      className={`button ${variant} ${small ? 'small' : ''} ${props.className || ''}`}
    >
      {children}
    </button>
  );
}
export function Badge({ value, children }: { value: string; children?: React.ReactNode }) {
  const good = [
    'published',
    'confirmed',
    'checked_in',
    'covered',
    'approved',
    'paid',
    'sent',
    'active',
    'present',
  ];
  const bad = [
    'unavailable',
    'unassigned',
    'not_eligible',
    'conflict',
    'failed',
    'no_show',
    'absent',
    'declined',
  ];
  return (
    <span
      className={`badge ${good.includes(value) ? 'good' : bad.includes(value) ? 'bad' : 'neutral'}`}
    >
      <i />
      {children || display(value)}
    </span>
  );
}
export function Heading({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow">{eyebrow || 'Al Mahdi Foundation'}</span>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="heading-actions">{actions}</div>}
    </div>
  );
}
export function Panel({
  title,
  description,
  action,
  children,
  className = '',
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-head">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
export function Empty({
  title = 'Nothing here yet',
  description,
  action,
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty">
      <CalendarDays size={28} strokeWidth={1.4} />
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}
export function Metric({
  label,
  value,
  detail,
  icon: Icon,
  tone = '',
}: {
  label: string;
  value: React.ReactNode;
  detail?: string;
  icon?: React.ElementType;
  tone?: string;
}) {
  return (
    <div className={`metric ${tone}`}>
      <div className="metric-top">
        <span>{label}</span>
        {Icon && <Icon size={18} />}
      </div>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}
export function Field({
  label,
  children,
  hint,
  full = false,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
  full?: boolean;
}) {
  return (
    <label className={`field ${full ? 'full' : ''}`}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Form({
  children,
  onSave,
  saveLabel = 'Save changes',
}: {
  children: React.ReactNode;
  onSave: (fd: FormData) => Promise<boolean | void>;
  saveLabel?: string;
}) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="edit-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setError('');
        setWorking(true);
        try {
          await onSave(new FormData(e.currentTarget));
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Unable to save.');
        } finally {
          setWorking(false);
        }
      }}
    >
      {children}
      {error && (
        <div role="alert" className="notice danger">
          {error}
        </div>
      )}
      <div className="form-footer">
        <Button variant="primary" type="submit" disabled={working}>
          {working ? <LoaderCircle size={16} className="spin" /> : <CheckCircle2 size={16} />}{' '}
          {working ? 'Saving…' : saveLabel}
        </Button>
      </div>
    </form>
  );
}
export const text = (fd: FormData, key: string) => String(fd.get(key) || '').trim();
export const values = (fd: FormData, key: string) => fd.getAll(key).map(String);
export function GroupChecks({
  data,
  selected = [],
  name = 'groupIds',
}: {
  data: Bootstrap;
  selected?: string[];
  name?: string;
}) {
  return (
    <fieldset className="group-checks">
      <legend>Teaching groups</legend>
      {data.subjects.map((s) => (
        <div key={s.id}>
          <strong>{s.name}</strong>
          <div>
            {data.groups
              .filter((g) => g.subjectId === s.id)
              .map((g) => (
                <label key={g.id}>
                  <input
                    name={name}
                    type="checkbox"
                    value={g.id}
                    defaultChecked={selected.includes(g.id)}
                  />
                  {g.name}
                </label>
              ))}
          </div>
        </div>
      ))}
    </fieldset>
  );
}
export function Modal({
  title,
  description,
  children,
  onClose,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    // Programmatic dismissal and replacement also need native focus restoration
    // before React disconnects this dialog. A layout cleanup precedes removal.
    return () => {
      if (el.open) el.close();
    };
  }, []);
  const dismiss = () => {
    if (ref.current?.open) ref.current.close();
    onClose();
  };
  return (
    <dialog
      ref={ref}
      className="modal"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      aria-labelledby="modal-title"
    >
      <header>
        <div>
          <h2 id="modal-title">{title}</h2>
          {description && <p>{description}</p>}
        </div>
        <Button variant="ghost" aria-label="Close dialog" onClick={dismiss}>
          <X size={20} />
        </Button>
      </header>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}
export function SessionSelect({
  data,
  session,
  setSessionId,
}: Pick<ViewProps, 'data' | 'session' | 'setSessionId'>) {
  return (
    <label className="session-select">
      <CalendarDays size={17} />
      <span className="sr-only">Sunday session</span>
      <select
        aria-label="Sunday session"
        value={session?.id || ''}
        onChange={(e) => setSessionId(e.target.value)}
      >
        {!data.sessions.length && <option value="">No Sundays scheduled</option>}
        {[...data.sessions]
          .sort((a, b) => a.date.localeCompare(b.date))
          .map((s) => (
            <option key={s.id} value={s.id}>
              {dateText(s.date, true)} · {display(s.status)}
            </option>
          ))}
      </select>
    </label>
  );
}
export function Agenda({
  session,
  items,
  edit,
  onEdit,
  onRemove,
}: {
  session: Session | null;
  items?: Session['items'];
  edit?: boolean;
  onEdit?: (item: Session['items'][number]) => void;
  onRemove?: (item: Session['items'][number]) => void;
}) {
  const list = items || session?.items || [];
  return list.length ? (
    <div className="agenda">
      {[...list]
        .sort((a, b) => a.start.localeCompare(b.start))
        .map((i) => (
          <div className="agenda-item" key={i.id}>
            <div className="agenda-time">
              <b>{i.start}</b>
              <span>{i.end}</span>
            </div>
            <div className={`agenda-marker ${i.kind.toLowerCase()}`} />
            <div className="agenda-content">
              <span className="eyebrow">{i.kind}</span>
              <h3>{i.title}</h3>
              <p>
                {i.location || 'Location to be confirmed'}
                {i.slots.length
                  ? ` · ${i.slots.length} staffing ${i.slots.length === 1 ? 'slot' : 'slots'}`
                  : ''}
              </p>
              {i.instructions && <small>{i.instructions}</small>}
            </div>
            {edit && (
              <div className="inline-actions">
                <Button small onClick={() => onEdit?.(i)}>
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  small
                  onClick={() => onRemove?.(i)}
                  aria-label={`Remove ${i.title}`}
                >
                  Remove
                </Button>
              </div>
            )}
          </div>
        ))}
    </div>
  ) : (
    <Empty
      title="Programme to be arranged"
      description="Add lessons and activities to create this Sunday’s programme."
    />
  );
}
export function Warning({ children }: { children: React.ReactNode }) {
  return (
    <div className="notice">
      <AlertTriangle size={17} />
      <div>{children}</div>
    </div>
  );
}
export function InlineError({ message }: { message: string }) {
  return message ? (
    <div role="alert" className="notice danger">
      {message}
    </div>
  ) : null;
}
export function Confirm({
  message,
  onConfirm,
  onCancel,
  label = 'Confirm',
}: {
  message: string;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack">
      <p>{message}</p>
      <div className="inline-actions">
        <Button
          variant="danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
            } finally {
              setBusy(false);
            }
          }}
        >
          {label}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
