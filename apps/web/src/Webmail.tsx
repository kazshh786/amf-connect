import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  lazy,
  Suspense,
} from 'react';
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Download,
  FileText,
  Folder,
  FolderPlus,
  Forward,
  Inbox,
  LoaderCircle,
  Mail,
  Paperclip,
  Plus,
  RefreshCw,
  Reply,
  ReplyAll,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Star,
  Trash2,
  Unplug,
  X,
} from 'lucide-react';
import type {
  MailAddress,
  MailComposeAttachment,
  MailDraft,
  MailDraftInput,
  MailDraftSummary,
  MailFolder,
  MailMessage,
  MailMessagePage,
  MailReference,
  MailSendAttempt,
  MailStatus,
  MailSummary,
} from '../../../packages/contracts/src/mail';
import { Button, Field, Heading, Modal, initials, type ViewProps } from './ui';
import {
  MAIL_HTML_MAX_BYTES,
  MAIL_TEXT_MAX_BYTES,
  mailTextBytes,
  safeEditorHtml,
  shortenMailQuote,
} from './mail-text';
import './webmail.css';

const DRAFTS = '__amf_drafts__';
const MailEditor = lazy(() => import('./MailEditor'));
// Rich text has a server-derived plain alternative. Dirty tracking compares
// the authored HTML, so undoing to a saved draft does not create phantom edits.
const draftSnapshot = (message: MailDraftInput) =>
  JSON.stringify({
    to: message.to,
    cc: message.cc,
    bcc: message.bcc,
    subject: message.subject,
    ...(message.html === undefined
      ? { text: message.text }
      : { html: safeEditorHtml(message.html) }),
    attachments: message.attachments,
    inReplyTo: message.inReplyTo,
    references: message.references,
  });
const interrupted = (e: unknown) => e instanceof Error && e.name === 'AbortError';
const messageOf = (e: unknown) =>
  e instanceof Error ? e.message : 'Email could not be loaded. Please try again.';
const referenceKey = (r: MailReference) => JSON.stringify([r.folder, r.uidValidity, r.uid]);
const referenceQuery = (r: MailReference) =>
  new URLSearchParams({ folder: r.folder, uidValidity: r.uidValidity, uid: String(r.uid) });
const names = (addresses: MailAddress[]) => addresses.map((a) => a.name || a.address).join(', ');
const addresses = (items: MailAddress[]) =>
  items.map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)).join(', ');
const bytes = (size: number) =>
  size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / 1024 / 1024).toFixed(1)} MB`;
const dateLabel = (value: string, full = false) => {
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? 'Date unavailable'
    : date.toLocaleString(
        'en-GB',
        full
          ? { dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/London' }
          : {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
              timeZone: 'Europe/London',
            },
      );
};
const folderLabel = (folder: MailFolder) =>
  folder.role === 'drafts' ? 'Mailbox drafts' : folder.name;
const folderIcon = (role: MailFolder['role']) =>
  ({
    inbox: Inbox,
    sent: Send,
    drafts: FileText,
    trash: Trash2,
    archive: Archive,
    junk: ShieldCheck,
    other: Folder,
  })[role];
const folderOrder: MailFolder['role'][] = [
  'inbox',
  'sent',
  'drafts',
  'archive',
  'junk',
  'trash',
  'other',
];

function useMailApi(p: ViewProps) {
  const mounted = useRef(true);
  const generation = useRef(0);
  const controllers = useRef(new Set<AbortController>());
  useEffect(() => {
    mounted.current = true;
    generation.current++;
    return () => {
      mounted.current = false;
      generation.current++;
      controllers.current.forEach((c) => c.abort());
      controllers.current.clear();
    };
  }, []);
  const api = useCallback(
    async <T,>(path: string, body?: unknown, binary = false): Promise<T> => {
      const epoch = generation.current;
      const token = await p.client.token();
      if (!mounted.current || epoch !== generation.current)
        throw new DOMException('Email session changed.', 'AbortError');
      const controller = new AbortController();
      controllers.current.add(controller);
      const timer = window.setTimeout(() => controller.abort(), path === 'send' ? 45000 : 30000);
      const current = async () =>
        mounted.current && epoch === generation.current && token === (await p.client.token());
      try {
        const response = await fetch(`${p.client.baseUrl}/v1/mail/${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        if (!(await current())) throw new DOMException('Email session changed.', 'AbortError');
        if (!response.ok) {
          const result = await response.json().catch(() => ({}));
          throw new Error(
            result.error ||
              'The email service could not complete that action. Your saved drafts are retained.',
          );
        }
        const result = binary ? await response.blob() : await response.json();
        if (!(await current())) throw new DOMException('Email session changed.', 'AbortError');
        return result as T;
      } catch (e) {
        if (!(await current())) throw new DOMException('Email session changed.', 'AbortError');
        if (controller.signal.aborted)
          throw new Error('The email service took too long to respond.');
        throw e;
      } finally {
        clearTimeout(timer);
        controllers.current.delete(controller);
      }
    },
    [p.client, p.data.actor.id],
  );
  return api;
}
type MailApi = ReturnType<typeof useMailApi>;

async function attachmentBlob(api: MailApi, reference: MailReference, id: string) {
  const query = referenceQuery(reference);
  query.set('attachmentId', id);
  return api<Blob>('attachment?' + query, undefined, true);
}
async function asBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('This attachment could not be read.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.readAsDataURL(blob);
  });
}

export default function Webmail(p: ViewProps) {
  return <MailboxSession key={p.data.actor.id + ':' + p.role} p={p} />;
}

function MailboxSession({ p }: { p: ViewProps }) {
  const api = useMailApi(p);
  const [status, setStatus] = useState<MailStatus | null>(null);
  const [folders, setFolders] = useState<MailFolder[]>([]);
  const [folder, setFolder] = useState('INBOX');
  const [messages, setMessages] = useState<MailSummary[]>([]);
  const [drafts, setDrafts] = useState<MailDraftSummary[]>([]);
  const [message, setMessage] = useState<MailMessage | null>(null);
  const [selected, setSelected] = useState<MailReference | null>(null);
  const [page, setPage] = useState<MailMessagePage | null>(null);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [unread, setUnread] = useState(false);
  const [flagged, setFlagged] = useState(false);
  const [loading, setLoading] = useState(true);
  const [listLoading, setListLoading] = useState(false);
  const [readerLoading, setReaderLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [readerError, setReaderError] = useState('');
  const [notice, setNotice] = useState('');
  const [settings, setSettings] = useState(false);
  const [connect, setConnect] = useState(false);
  const [newFolder, setNewFolder] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [compose, setCompose] = useState<{
    key: string;
    draft?: MailDraft;
    input?: MailDraftInput;
    original?: MailMessage;
  } | null>(null);
  const listRequest = useRef(0);
  const messageRequest = useRef(0);
  const selectedRef = useRef<MailReference | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const loadStatus = useCallback(async () => {
    try {
      const result = await api<MailStatus>('status');
      setStatus(result);
      setError('');
    } catch (e) {
      if (!interrupted(e)) setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }, [api]);
  const loadFolders = useCallback(async () => {
    try {
      const result = await api<{ folders: MailFolder[] }>('folders');
      setFolders(result.folders);
    } catch (e) {
      if (!interrupted(e)) setError(messageOf(e));
    }
  }, [api]);
  const loadList = useCallback(
    async (cursor?: string) => {
      const request = ++listRequest.current;
      setListLoading(true);
      setError('');
      try {
        if (folder === DRAFTS) {
          const result = await api<{ drafts: MailDraftSummary[] }>('drafts');
          if (request === listRequest.current) setDrafts(result.drafts);
        } else {
          const params = new URLSearchParams({ folder });
          if (search) params.set('q', search);
          if (unread) params.set('unread', 'true');
          if (flagged) params.set('flagged', 'true');
          if (cursor) params.set('cursor', cursor);
          const result = await api<MailMessagePage>('messages?' + params);
          if (request !== listRequest.current) return;
          setPage(result);
          setMessages((old) =>
            cursor
              ? [
                  ...old,
                  ...result.messages.filter(
                    (m) =>
                      !old.some((o) => referenceKey(o.reference) === referenceKey(m.reference)),
                  ),
                ]
              : result.messages,
          );
        }
      } catch (e) {
        if (request === listRequest.current && !interrupted(e)) setError(messageOf(e));
      } finally {
        if (request === listRequest.current) setListLoading(false);
      }
    },
    [api, folder, search, unread, flagged],
  );
  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);
  useEffect(() => {
    if (!status?.connected) return;
    void loadFolders();
  }, [status?.connected, loadFolders]);
  useEffect(() => {
    if (!status?.connected) return;
    setMessages([]);
    setDrafts([]);
    setPage(null);
    setMessage(null);
    setSelected(null);
    selectedRef.current = null;
    messageRequest.current++;
    void loadList();
  }, [status?.connected, loadList]);
  const refresh = async () => {
    await Promise.all([loadFolders(), loadList()]);
  };
  const updateSummary = (reference: MailReference, patch: Partial<MailSummary>) => {
    setMessages((values) =>
      values.map((m) =>
        referenceKey(m.reference) === referenceKey(reference) ? { ...m, ...patch } : m,
      ),
    );
    setMessage((value) =>
      value && referenceKey(value.reference) === referenceKey(reference)
        ? { ...value, ...patch }
        : value,
    );
  };
  const changeFlags = async (
    reference: MailReference,
    patch: { seen?: boolean; flagged?: boolean },
  ) => {
    await api('flags', { reference, ...patch });
    updateSummary(reference, patch);
    void loadFolders();
  };
  const openMessage = async (reference: MailReference) => {
    const request = ++messageRequest.current;
    selectedRef.current = reference;
    setSelected(reference);
    setMessage(null);
    setReaderLoading(true);
    setReaderError('');
    try {
      const result = await api<{ message: MailMessage }>('message?' + referenceQuery(reference));
      if (request !== messageRequest.current) return;
      setMessage(result.message);
      requestAnimationFrame(() => titleRef.current?.focus());
      if (!result.message.seen) {
        try {
          await changeFlags(reference, { seen: true });
        } catch (e) {
          if (request === messageRequest.current && !interrupted(e))
            setReaderError(
              'The message opened, but its read status could not be updated. ' + messageOf(e),
            );
        }
      }
    } catch (e) {
      if (request === messageRequest.current && !interrupted(e)) setReaderError(messageOf(e));
    } finally {
      if (request === messageRequest.current) setReaderLoading(false);
    }
  };
  const back = () => {
    const current = selectedRef.current;
    messageRequest.current++;
    selectedRef.current = null;
    setSelected(null);
    setMessage(null);
    setReaderError('');
    setReaderLoading(false);
    requestAnimationFrame(() => {
      const buttons = Array.from(
        listRef.current?.querySelectorAll<HTMLButtonElement>('[data-message-key]') || [],
      );
      (
        buttons.find((b) => b.dataset.messageKey === (current ? referenceKey(current) : '')) ||
        buttons[0]
      )?.focus();
    });
  };
  const action = async (fn: () => Promise<void>) => {
    setWorking(true);
    setReaderError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      if (!interrupted(e)) setReaderError(messageOf(e));
    } finally {
      setWorking(false);
    }
  };
  const move = (destination: string) => {
    if (!message) return;
    const reference = message.reference;
    void action(async () => {
      await api('move', { reference, destination });
      setMessages((values) =>
        values.filter((m) => referenceKey(m.reference) !== referenceKey(reference)),
      );
      back();
      setMoveOpen(false);
      setNotice('Message moved.');
      void loadFolders();
    });
  };
  const blank = (): MailDraftInput => ({
    to: [],
    cc: [],
    bcc: [],
    subject: '',
    text: status?.signature ? '\n\n' + status.signature : '',
    attachments: [],
  });
  const begin = () => setCompose({ key: crypto.randomUUID(), input: blank() });
  const reply = (mode: 'reply' | 'all' | 'forward') => {
    if (!message) return;
    const own = status?.address?.toLowerCase();
    const replyTo = (message as MailMessage & { replyTo?: MailAddress[] }).replyTo;
    const senders = replyTo?.length ? replyTo : message.from;
    const unique = (items: string[]) => [...new Set(items.filter((v) => v.toLowerCase() !== own))];
    const to =
      mode === 'forward'
        ? []
        : unique([
            ...senders.map((a) => a.address),
            ...(mode === 'all' ? message.to.map((a) => a.address) : []),
          ]);
    const cc =
      mode === 'all' ? unique(message.cc.map((a) => a.address)).filter((a) => !to.includes(a)) : [];
    const prefix = mode === 'forward' ? 'Fwd:' : 'Re:';
    const subject = (
      new RegExp(`^${mode === 'forward' ? '(fwd?|fw)' : 're'}:`, 'i').test(message.subject)
        ? message.subject
        : `${prefix} ${message.subject}`
    ).slice(0, 255);
    const originalText = `\n\n${status?.signature ? status.signature + '\n\n' : ''}— ${mode === 'forward' ? 'Forwarded message' : 'Original message'} —\nFrom: ${addresses(message.from)}\nDate: ${dateLabel(message.date, true)}\nSubject: ${message.subject}\n\n${message.text}`;
    const quote = shortenMailQuote(originalText);
    const validMessageId = (id: string) =>
      id.length <= 998 && /^<[^<>\s\r\n]+@[^<>\s\r\n]+>$/.test(id);
    setCompose({
      key: crypto.randomUUID(),
      input: {
        ...blank(),
        to,
        cc,
        subject,
        text: quote,
        ...(mode !== 'forward' && message.messageId && validMessageId(message.messageId)
          ? {
              inReplyTo: message.messageId,
              references: [...new Set([...message.references, message.messageId])]
                .filter(validMessageId)
                .slice(-30),
            }
          : {}),
      },
      ...(mode === 'forward' && message.attachments.length ? { original: message } : {}),
    });
  };
  const openDraft = async (id: string) => {
    setWorking(true);
    setError('');
    try {
      const result = await api<{ draft: MailDraft }>('drafts/' + encodeURIComponent(id));
      setCompose({ key: result.draft.id, draft: result.draft });
    } catch (e) {
      if (!interrupted(e)) setError(messageOf(e));
    } finally {
      setWorking(false);
    }
  };
  const sortedFolders = useMemo(
    () =>
      [...folders].sort(
        (a, b) =>
          folderOrder.indexOf(a.role) - folderOrder.indexOf(b.role) || a.name.localeCompare(b.name),
      ),
    [folders],
  );
  const currentFolder = folders.find((f) => f.path === folder);
  const visibleDrafts = drafts.filter(
    (d) => !search || `${d.subject} ${d.to.join(' ')}`.toLowerCase().includes(search.toLowerCase()),
  );
  const related = message
    ? messages.filter(
        (m) =>
          referenceKey(m.reference) !== referenceKey(message.reference) &&
          ((message.threadKey && m.threadKey === message.threadKey) ||
            (message.messageId &&
              (m.references.includes(message.messageId) || m.inReplyTo === message.messageId)) ||
            (m.messageId &&
              (message.references.includes(m.messageId) || message.inReplyTo === m.messageId))),
      )
    : [];
  const clearConnection = () => {
    listRequest.current++;
    messageRequest.current++;
    setFolders([]);
    setMessages([]);
    setDrafts([]);
    setMessage(null);
    setSelected(null);
    setCompose(null);
    setStatus(null);
    setSettings(false);
    void loadStatus();
  };

  return (
    <div className="mail-page">
      <Heading
        eyebrow="A more connected community"
        title="Your staff email"
        description={
          status?.connected
            ? status.address
            : 'Your AMF mailbox, together with your Madrassa workspace.'
        }
        actions={
          status?.connected ? (
            <>
              <Button
                onClick={() => void refresh()}
                disabled={listLoading}
                aria-label="Refresh email"
              >
                <RefreshCw size={17} className={listLoading ? 'spin' : ''} />
                <span>Refresh</span>
              </Button>
              <Button onClick={() => setSettings(true)} aria-label="Mailbox settings">
                <Settings2 size={17} />
                <span>Settings</span>
              </Button>
              <Button variant="primary" onClick={begin}>
                <Plus size={17} />
                Compose
              </Button>
            </>
          ) : undefined
        }
      />
      {notice && (
        <div className="notice good mail-notice" role="status">
          <Check size={18} />
          <span>{notice}</span>
          <Button
            variant="ghost"
            small
            aria-label="Dismiss email notice"
            onClick={() => setNotice('')}
          >
            <X size={16} />
          </Button>
        </div>
      )}
      {error && (
        <div className="notice danger mail-notice" role="alert">
          <span>{error}</span>
          <Button small onClick={() => void (status?.connected ? refresh() : loadStatus())}>
            Try again
          </Button>
        </div>
      )}
      {loading ? (
        <div className="mail-loading" role="status">
          <LoaderCircle className="spin" size={24} />
          Opening email…
        </div>
      ) : !status?.connected ? (
        <section className="mail-connect-card" aria-label="Connect your staff mailbox">
          <div className="mail-connect-art" aria-hidden="true">
            <div>
              <Mail size={48} strokeWidth={1.3} />
              <span>
                <ShieldCheck size={22} />
              </span>
            </div>
            <i />
            <i />
          </div>
          <div className="mail-connect-copy">
            <span className="eyebrow">Your address. A fresh space.</span>
            <h2>Bring your staff email into AMF Connect</h2>
            <p>
              Read and reply to your existing <strong>@almahdifoundation.co.uk</strong> emails, keep
              your folders organised and prepare messages without leaving your workspace.
            </p>
            <div className="mail-connect-points">
              <span>
                <Inbox size={18} />
                Your existing inbox and folders
              </span>
              <span>
                <FileText size={18} />
                Drafts saved as you choose
              </span>
              <span>
                <ShieldCheck size={18} />A private connection for your account
              </span>
            </div>
            {status && !status.configured ? (
              <div className="notice" role="status">
                <strong>Email setup is being completed.</strong>
                <p>
                  {status.reason ||
                    'Administration needs to finish the secure connection to the mail service before you connect your mailbox.'}
                </p>
              </div>
            ) : (
              <Button variant="primary" onClick={() => setConnect(true)}>
                <Mail size={18} />
                Connect mailbox
                <ArrowRight size={17} />
              </Button>
            )}
            <p className="small muted">
              Use your existing mailbox password. Your AMF Connect sign-in and mailbox connection
              are managed separately.
            </p>
          </div>
        </section>
      ) : (
        <>
          {!status.sendingEnabled && (
            <div className="notice mail-send-disabled" role="status">
              <ShieldCheck size={18} />
              <span>
                <strong>Sending is not enabled yet.</strong> You can read email and save drafts.
                Your draft will stay here until sending is enabled.
              </span>
            </div>
          )}
          <div className="mail-workspace" data-reader-open={!!selected}>
            <aside className="mail-folder-rail" aria-label="Email folders">
              <div className="mail-folder-heading">
                <span className="eyebrow">Your mailbox</span>
                <Button
                  variant="ghost"
                  small
                  aria-label="Create email folder"
                  onClick={() => setNewFolder(true)}
                >
                  <FolderPlus size={17} />
                </Button>
              </div>
              {sortedFolders.map((f) => {
                const Icon = folderIcon(f.role);
                return (
                  <button
                    key={f.path}
                    className={'mail-folder-button ' + (folder === f.path ? 'active' : '')}
                    aria-current={folder === f.path ? 'page' : undefined}
                    onClick={() => setFolder(f.path)}
                  >
                    <Icon size={18} />
                    <span>{folderLabel(f)}</span>
                    {f.unread > 0 && <b>{f.unread}</b>}
                  </button>
                );
              })}
              <div className="mail-folder-divider" />
              <button
                className={'mail-folder-button ' + (folder === DRAFTS ? 'active' : '')}
                onClick={() => setFolder(DRAFTS)}
                aria-current={folder === DRAFTS ? 'page' : undefined}
              >
                <FileText size={18} />
                <span>Drafts</span>
              </button>
              <p className="mail-privacy-note">
                <ShieldCheck size={16} />
                Only your connected mailbox appears here.
              </p>
            </aside>
            <div className="mail-mailbox">
              <div className="mail-mobile-folders">
                <label>
                  <Folder size={17} />
                  <span className="sr-only">Email folder</span>
                  <select
                    aria-label="Email folder"
                    value={folder}
                    onChange={(e) => setFolder(e.target.value)}
                  >
                    {sortedFolders.map((f) => (
                      <option value={f.path} key={f.path}>
                        {folderLabel(f)}
                        {f.unread ? ` (${f.unread} unread)` : ''}
                      </option>
                    ))}
                    <option value={DRAFTS}>Drafts</option>
                  </select>
                </label>
                <Button
                  variant="ghost"
                  aria-label="Create email folder"
                  onClick={() => setNewFolder(true)}
                >
                  <FolderPlus size={19} />
                </Button>
              </div>
              <div className="mail-search-tools">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setSearch(query.trim());
                  }}
                >
                  <Search size={18} />
                  <input
                    aria-label="Search email"
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={folder === DRAFTS ? 'Search your drafts' : 'Search this folder'}
                  />
                  <Button type="submit" small>
                    Search
                  </Button>
                </form>
                <div className="mail-filter-buttons">
                  <Button
                    small
                    aria-pressed={unread}
                    disabled={folder === DRAFTS}
                    onClick={() => setUnread((v) => !v)}
                  >
                    Unread
                  </Button>
                  <Button
                    small
                    aria-pressed={flagged}
                    disabled={folder === DRAFTS}
                    onClick={() => setFlagged((v) => !v)}
                  >
                    <Star size={15} />
                    Starred
                  </Button>
                </div>
              </div>
              <div className="mail-panes">
                <section
                  className="mail-message-list"
                  aria-label={folder === DRAFTS ? 'Saved email drafts' : 'Email messages'}
                  ref={listRef}
                >
                  <div className="mail-list-heading">
                    <h2>
                      {folder === DRAFTS
                        ? 'Drafts'
                        : currentFolder
                          ? folderLabel(currentFolder)
                          : folder}
                    </h2>
                    <span>
                      {listLoading
                        ? 'Updating…'
                        : folder === DRAFTS
                          ? `${visibleDrafts.length} saved`
                          : `${messages.length} shown`}
                    </span>
                  </div>
                  {folder === DRAFTS && (
                    <p className="mail-list-note">
                      Saved in AMF Connect for this mailbox. Open a draft to continue.
                    </p>
                  )}
                  {currentFolder?.role === 'drafts' && (
                    <p className="mail-list-note">
                      Drafts from your mail service. Messages you prepare in AMF are under Drafts.
                    </p>
                  )}
                  {search && (
                    <div className="mail-search-summary">
                      Results for “{search}”
                      <Button
                        variant="ghost"
                        small
                        aria-label="Clear email search"
                        onClick={() => {
                          setQuery('');
                          setSearch('');
                        }}
                      >
                        <X size={15} />
                      </Button>
                    </div>
                  )}
                  {search && page?.hasMore && (
                    <p className="mail-list-note">
                      Search checks a section of this folder at a time. Load earlier messages to
                      continue through older email.
                    </p>
                  )}
                  {listLoading && !messages.length && !drafts.length ? (
                    <div className="mail-loading" role="status">
                      <LoaderCircle size={20} className="spin" />
                      Loading {folder === DRAFTS ? 'drafts' : 'messages'}…
                    </div>
                  ) : folder === DRAFTS ? (
                    visibleDrafts.length ? (
                      visibleDrafts.map((d) => (
                        <button
                          className="mail-draft-row"
                          key={d.id}
                          disabled={working}
                          onClick={() => void openDraft(d.id)}
                        >
                          <span>
                            <FileText size={18} />
                            <b>{d.subject || 'No subject'}</b>
                          </span>
                          <small>
                            {d.to.length ? 'To: ' + d.to.join(', ') : 'No recipients yet'}
                          </small>
                          <span className="mail-draft-meta">
                            <small>{dateLabel(d.updatedAt)}</small>
                            {d.sendState && (
                              <em>
                                {d.sendState === 'accepted'
                                  ? 'Accepted by server'
                                  : d.sendState === 'unknown'
                                    ? 'Check send status'
                                    : d.sendState}
                              </em>
                            )}
                          </span>
                        </button>
                      ))
                    ) : (
                      <MailEmpty
                        title="No saved drafts"
                        text="Start a message, then choose Save draft to keep it here."
                      />
                    )
                  ) : messages.length ? (
                    messages.map((m) => (
                      <div
                        className={
                          'mail-summary ' +
                          (!m.seen ? 'unread ' : '') +
                          (selected && referenceKey(selected) === referenceKey(m.reference)
                            ? 'selected'
                            : '')
                        }
                        key={referenceKey(m.reference)}
                      >
                        <button
                          className="mail-summary-open"
                          data-message-key={referenceKey(m.reference)}
                          aria-label={`${m.seen ? '' : 'Unread: '}${m.subject || 'No subject'} from ${names(m.from) || 'Unknown sender'}`}
                          aria-current={
                            selected && referenceKey(selected) === referenceKey(m.reference)
                              ? 'true'
                              : undefined
                          }
                          onClick={() => void openMessage(m.reference)}
                        >
                          <span className="mail-summary-top">
                            <strong>
                              {currentFolder?.role === 'sent'
                                ? 'To: ' + names(m.to)
                                : names(m.from) || 'Unknown sender'}
                            </strong>
                            <time dateTime={m.date}>{dateLabel(m.date)}</time>
                          </span>
                          <span className="mail-summary-subject">
                            {!m.seen && <i aria-label="Unread" />}
                            {m.subject || 'No subject'}
                            {m.hasAttachments && (
                              <Paperclip size={14} aria-label="Has attachments" />
                            )}
                          </span>
                          <span className="mail-summary-detail">
                            {m.from[0]?.address || 'Address unavailable'}
                          </span>
                        </button>
                        <button
                          className={'mail-star ' + (m.flagged ? 'starred' : '')}
                          aria-label={(m.flagged ? 'Unstar ' : 'Star ') + (m.subject || 'message')}
                          aria-pressed={m.flagged}
                          onClick={() =>
                            void changeFlags(m.reference, { flagged: !m.flagged }).catch((e) => {
                              if (!interrupted(e)) setError(messageOf(e));
                            })
                          }
                        >
                          <Star size={17} fill={m.flagged ? 'currentColor' : 'none'} />
                        </button>
                      </div>
                    ))
                  ) : !error ? (
                    <MailEmpty
                      title={
                        page?.hasMore
                          ? 'No matches in this section'
                          : search || unread || flagged
                            ? 'No matching messages'
                            : 'All clear here'
                      }
                      text={
                        page?.hasMore
                          ? 'Continue to earlier messages to search more of this folder.'
                          : search || unread || flagged
                            ? 'Try another search or clear your filters.'
                            : 'New messages will appear in this folder when they arrive.'
                      }
                    />
                  ) : null}
                  {folder !== DRAFTS && page?.hasMore && page.nextCursor && (
                    <div className="mail-load-more">
                      <Button disabled={listLoading} onClick={() => void loadList(page.nextCursor)}>
                        {listLoading ? 'Loading…' : 'Load earlier messages'}
                        <ChevronDown size={16} />
                      </Button>
                    </div>
                  )}
                </section>
                <section className="mail-reader" aria-label="Email reading pane">
                  {selected && (
                    <div className="mail-reader-back">
                      <Button variant="ghost" small onClick={back}>
                        <ArrowLeft size={17} />
                        Back to messages
                      </Button>
                    </div>
                  )}
                  {readerLoading ? (
                    <div className="mail-loading" role="status">
                      <LoaderCircle className="spin" size={24} />
                      Opening message…
                    </div>
                  ) : message ? (
                    <>
                      <div className="mail-reader-toolbar">
                        <div>
                          <Button small disabled={working} onClick={() => reply('reply')}>
                            <Reply size={17} />
                            Reply
                          </Button>
                          <Button small disabled={working} onClick={() => reply('all')}>
                            <ReplyAll size={17} />
                            Reply all
                          </Button>
                          <Button small disabled={working} onClick={() => reply('forward')}>
                            <Forward size={17} />
                            Forward
                          </Button>
                        </div>
                        <div>
                          <Button
                            small
                            variant="ghost"
                            aria-label={message.seen ? 'Mark unread' : 'Mark read'}
                            disabled={working}
                            onClick={() =>
                              void action(async () =>
                                changeFlags(message.reference, { seen: !message.seen }),
                              )
                            }
                          >
                            <Mail size={17} />
                          </Button>
                          <Button
                            small
                            variant="ghost"
                            aria-label={message.flagged ? 'Unstar message' : 'Star message'}
                            disabled={working}
                            onClick={() =>
                              void action(async () =>
                                changeFlags(message.reference, { flagged: !message.flagged }),
                              )
                            }
                          >
                            <Star size={17} fill={message.flagged ? 'currentColor' : 'none'} />
                          </Button>
                          {folders.some((f) => f.role === 'archive' && f.path !== folder) && (
                            <Button
                              small
                              variant="ghost"
                              aria-label="Archive"
                              disabled={working}
                              onClick={() => move(folders.find((f) => f.role === 'archive')!.path)}
                            >
                              <Archive size={17} />
                            </Button>
                          )}
                          {folders.some((f) => f.role === 'trash' && f.path !== folder) && (
                            <Button
                              small
                              variant="ghost"
                              aria-label="Move to trash"
                              disabled={working}
                              onClick={() => move(folders.find((f) => f.role === 'trash')!.path)}
                            >
                              <Trash2 size={17} />
                            </Button>
                          )}
                          <Button
                            small
                            variant="ghost"
                            aria-label="Move message"
                            disabled={working}
                            onClick={() => setMoveOpen(true)}
                          >
                            <Folder size={17} />
                          </Button>
                        </div>
                      </div>
                      {readerError && (
                        <div className="notice danger" role="alert">
                          {readerError}
                        </div>
                      )}
                      <div className="mail-message-heading">
                        <span className="eyebrow">
                          {message.flagged ? 'Starred message' : 'Email'}
                        </span>
                        <h2 tabIndex={-1} ref={titleRef}>
                          {message.subject || 'No subject'}
                        </h2>
                        <div className="mail-sender">
                          <span className="avatar">{initials(names(message.from) || '?')}</span>
                          <div>
                            <strong>{names(message.from) || 'Unknown sender'}</strong>
                            <span>{message.from.map((a) => a.address).join(', ')}</span>
                          </div>
                        </div>
                        <dl>
                          <div>
                            <dt>To</dt>
                            <dd>{addresses(message.to) || 'Undisclosed recipients'}</dd>
                          </div>
                          {message.cc.length > 0 && (
                            <div>
                              <dt>Cc</dt>
                              <dd>{addresses(message.cc)}</dd>
                            </div>
                          )}
                          <div>
                            <dt>Sent</dt>
                            <dd>{dateLabel(message.date, true)}</dd>
                          </div>
                        </dl>
                      </div>
                      <MessageBody message={message} />
                      {message.attachments.length > 0 && (
                        <div className="mail-attachments">
                          <h3>
                            <Paperclip size={17} />
                            {message.attachments.length} attachment
                            {message.attachments.length === 1 ? '' : 's'}
                          </h3>
                          {message.attachments.map((a) => (
                            <Button
                              key={a.id}
                              aria-label={'Download ' + a.name}
                              onClick={() =>
                                void action(async () => {
                                  const blob = await attachmentBlob(api, message.reference, a.id);
                                  const url = URL.createObjectURL(blob);
                                  const link = document.createElement('a');
                                  link.href = url;
                                  link.download = a.name;
                                  link.click();
                                  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                                })
                              }
                              disabled={working}
                            >
                              <FileText size={19} />
                              <span>
                                <b>{a.name}</b>
                                <small>{bytes(a.size)}</small>
                              </span>
                              <Download size={16} />
                            </Button>
                          ))}
                        </div>
                      )}
                      {related.length > 0 && (
                        <div className="mail-related">
                          <h3>Related messages in this folder</h3>
                          <p className="small muted">From the messages currently loaded.</p>
                          {related.map((m) => (
                            <button
                              key={referenceKey(m.reference)}
                              onClick={() => void openMessage(m.reference)}
                            >
                              <span>
                                <strong>{m.subject || 'No subject'}</strong>
                                <small>
                                  {names(m.from)} · {dateLabel(m.date)}
                                </small>
                              </span>
                              <ArrowRight size={17} />
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  ) : readerError ? (
                    <div className="notice danger" role="alert">
                      {readerError}
                      <Button small onClick={() => selected && void openMessage(selected)}>
                        Try again
                      </Button>
                    </div>
                  ) : (
                    <MailEmpty
                      title="A little room to focus"
                      text="Select a message to read it here, or compose a new email."
                      icon
                    />
                  )}
                </section>
              </div>
            </div>
          </div>
        </>
      )}
      {connect && status && (
        <ConnectMailbox
          api={api}
          status={status}
          initialAddress={
            p.data.actor.email.endsWith('@almahdifoundation.co.uk') ? p.data.actor.email : ''
          }
          initialName={p.data.actor.name}
          onClose={() => setConnect(false)}
          onConnected={() => {
            setConnect(false);
            setLoading(true);
            void loadStatus();
          }}
        />
      )}
      {settings && status && (
        <MailboxSettings
          api={api}
          status={status}
          onClose={() => setSettings(false)}
          onSaved={() => {
            setSettings(false);
            void loadStatus();
            setNotice('Mailbox settings saved.');
          }}
          onDisconnected={clearConnection}
        />
      )}
      {newFolder && (
        <FolderForm
          api={api}
          onClose={() => setNewFolder(false)}
          onSaved={() => {
            setNewFolder(false);
            void loadFolders();
            setNotice('Folder created.');
          }}
        />
      )}
      {moveOpen && message && (
        <MoveMessage
          folders={sortedFolders.filter((f) => f.path !== folder)}
          working={working}
          error={readerError}
          onClose={() => setMoveOpen(false)}
          onMove={move}
        />
      )}
      {compose && status && (
        <Composer
          key={compose.key}
          api={api}
          status={status}
          draft={compose.draft}
          input={compose.input}
          original={compose.original}
          onClose={() => {
            setCompose(null);
            void loadList();
          }}
          onSaved={() => {
            if (folder === DRAFTS) void loadList();
          }}
        />
      )}
    </div>
  );
}

function MailEmpty({ title, text, icon = false }: { title: string; text: string; icon?: boolean }) {
  return (
    <div className={'mail-empty ' + (icon ? 'mail-empty-reader' : '')}>
      <span>
        <Mail size={icon ? 36 : 25} strokeWidth={1.4} />
      </span>
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}
/** Keep even a malformed API response passive before it enters the sandboxed frame. */
function passiveMailHtml(html: string): string {
  // Template contents have no browsing context, so parsing cannot fetch an image first.
  const template = document.createElement('template');
  template.innerHTML = html;
  const tags = new Set([
    'P',
    'BR',
    'DIV',
    'SPAN',
    'STRONG',
    'B',
    'EM',
    'I',
    'U',
    'S',
    'BLOCKQUOTE',
    'PRE',
    'CODE',
    'UL',
    'OL',
    'LI',
    'HR',
    'H1',
    'H2',
    'H3',
    'H4',
    'TABLE',
    'THEAD',
    'TBODY',
    'TR',
    'TD',
    'TH',
    'A',
  ]);
  const styles: Record<string, RegExp> = {
    color: /^(#[0-9a-f]{3,8}|rgba?\([\d,. %]+\)|[a-z]{3,20})$/i,
    'background-color': /^(#[0-9a-f]{3,8}|rgba?\([\d,. %]+\)|[a-z]{3,20})$/i,
    'font-weight': /^(normal|bold|[1-9]00)$/,
    'font-style': /^(normal|italic)$/,
    'text-align': /^(left|right|center|justify)$/,
    'text-decoration': /^(none|underline|line-through)$/,
    'white-space': /^(normal|pre-wrap|pre-line)$/,
    'border-collapse': /^(collapse|separate)$/,
  };
  for (const element of template.content.querySelectorAll<HTMLElement>('*')) {
    if (!tags.has(element.tagName) || element.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
      element.remove();
      continue;
    }
    const href = element.getAttribute('href');
    const title = element.getAttribute('title');
    const colspan = element.getAttribute('colspan');
    const rowspan = element.getAttribute('rowspan');
    const formatting = Object.entries(styles).flatMap(([property, valid]) => {
      const value = element.style.getPropertyValue(property).trim();
      return valid.test(value) ? [`${property}:${value}`] : [];
    });
    for (const attribute of Array.from(element.attributes)) element.removeAttribute(attribute.name);
    if (formatting.length) element.setAttribute('style', formatting.join(';'));
    if (element.tagName === 'A' && href) {
      try {
        const url = new URL(href);
        if (['https:', 'http:', 'mailto:'].includes(url.protocol)) {
          element.setAttribute('href', url.href);
          element.setAttribute('target', '_blank');
          element.setAttribute('rel', 'noopener noreferrer nofollow');
          if (title) element.setAttribute('title', title);
        }
      } catch {
        // Relative, malformed and active links remain readable text.
      }
    }
    if (['TD', 'TH'].includes(element.tagName)) {
      if (colspan && /^[1-9]\d?$/.test(colspan)) element.setAttribute('colspan', colspan);
      if (rowspan && /^[1-9]\d?$/.test(rowspan)) element.setAttribute('rowspan', rowspan);
    }
  }
  return template.innerHTML;
}

function MessageBody({ message }: { message: MailMessage }) {
  const [formatted, setFormatted] = useState(false);
  useEffect(
    () => setFormatted(false),
    [message.reference.folder, message.reference.uid, message.reference.uidValidity],
  );
  const passiveHtml = useMemo(
    () => (formatted && message.html ? passiveMailHtml(message.html) : ''),
    [formatted, message.html],
  );
  const srcDoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"><meta name="referrer" content="no-referrer"><style>html{font-size:16px}body{font-family:system-ui,sans-serif;line-height:1.6;color:#20382f;margin:16px;overflow-wrap:anywhere}img,table{max-width:100%}pre{white-space:pre-wrap}a{color:#24594a;text-decoration:underline}</style></head><body>${passiveHtml}</body></html>`;
  return (
    <div className="mail-message-body">
      {message.remoteContentBlocked && (
        <p className="mail-image-note">
          <ShieldCheck size={15} />
          External images and tracking content are blocked.
        </p>
      )}
      {message.html && (
        <Button variant="ghost" small onClick={() => setFormatted((v) => !v)}>
          {formatted ? 'Show plain text' : 'Show formatted email'}
        </Button>
      )}
      {formatted && message.html ? (
        <iframe
          title="Formatted email content"
          sandbox="allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="no-referrer"
          srcDoc={srcDoc}
        />
      ) : (
        <div className="mail-message-text">
          {message.text ||
            'This message has no plain-text content. Use the formatted view if available.'}
        </div>
      )}
    </div>
  );
}

function ConnectMailbox({
  api,
  status,
  initialAddress,
  initialName,
  onClose,
  onConnected,
}: {
  api: MailApi;
  status: MailStatus;
  initialAddress: string;
  initialName: string;
  onClose: () => void;
  onConnected: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <Modal
      title="Connect mailbox"
      description="Use the details for your existing AMF email account."
      onClose={onClose}
    >
      <form
        className="mail-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          setBusy(true);
          setError('');
          try {
            await api('connect', {
              address: String(data.get('address') || '').trim(),
              password: String(data.get('password') || ''),
              displayName: String(data.get('displayName') || '').trim(),
            });
            onConnected();
          } catch (err) {
            if (!interrupted(err)) setError(messageOf(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Mailbox address">
          <input
            name="address"
            type="email"
            required
            autoComplete="username"
            defaultValue={initialAddress}
            placeholder="your.name@almahdifoundation.co.uk"
          />
        </Field>
        <Field
          label="Mailbox password"
          hint="Use your email password, which may be different from your AMF Connect password."
        >
          <input name="password" type="password" required autoComplete="current-password" />
        </Field>
        <Field label="Sender name">
          <input name="displayName" defaultValue={initialName} maxLength={120} />
        </Field>
        <p className="small muted">
          Your connection belongs to your AMF account. Other staff cannot open your inbox through
          their accounts.
        </p>
        {error && (
          <div className="notice danger" role="alert">
            {error}
          </div>
        )}
        <div className="mail-dialog-actions">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy || !status.configured}>
            {busy ? <LoaderCircle className="spin" size={17} /> : <ShieldCheck size={17} />}
            {busy ? 'Connecting…' : 'Connect mailbox'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function MailboxSettings({
  api,
  status,
  onClose,
  onSaved,
  onDisconnected,
}: {
  api: MailApi;
  status: MailStatus;
  onClose: () => void;
  onSaved: () => void;
  onDisconnected: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [disconnect, setDisconnect] = useState(false);
  return (
    <Modal title="Mailbox settings" description={status.address} onClose={onClose}>
      <form
        className="mail-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          setBusy(true);
          setError('');
          try {
            await api('profile', {
              displayName: String(data.get('displayName') || '').trim(),
              signature: String(data.get('signature') || ''),
            });
            onSaved();
          } catch (err) {
            if (!interrupted(err)) setError(messageOf(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Sender name">
          <input name="displayName" defaultValue={status.displayName || ''} maxLength={120} />
        </Field>
        <Field label="Email signature" hint="Added when you start a new message or reply.">
          <textarea
            name="signature"
            rows={5}
            defaultValue={status.signature || ''}
            maxLength={4000}
          />
        </Field>
        {error && (
          <div className="notice danger" role="alert">
            {error}
          </div>
        )}
        <div className="mail-dialog-actions">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save mailbox settings'}
          </Button>
        </div>
      </form>
      <div className="mail-disconnect">
        {disconnect ? (
          <>
            <h3>Disconnect this mailbox?</h3>
            <p>
              Your messages stay with your email provider. Reconnect to use this mailbox in AMF
              again.
            </p>
            <div className="inline-actions">
              <Button disabled={busy} onClick={() => setDisconnect(false)}>
                Keep connected
              </Button>
              <Button
                variant="danger"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError('');
                  try {
                    await api('disconnect', {});
                    onDisconnected();
                  } catch (e) {
                    if (!interrupted(e)) setError(messageOf(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Confirm disconnect
              </Button>
            </div>
          </>
        ) : (
          <Button variant="ghost" onClick={() => setDisconnect(true)}>
            <Unplug size={17} />
            Disconnect mailbox
          </Button>
        )}
      </div>
    </Modal>
  );
}
function FolderForm({
  api,
  onClose,
  onSaved,
}: {
  api: MailApi;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <Modal title="Create email folder" onClose={onClose}>
      <form
        className="mail-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          setBusy(true);
          setError('');
          try {
            await api('folders/create', { name: String(fd.get('name') || '').trim() });
            onSaved();
          } catch (err) {
            if (!interrupted(err)) setError(messageOf(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Folder name">
          <input required name="name" maxLength={80} />
        </Field>
        {error && (
          <div className="notice danger" role="alert">
            {error}
          </div>
        )}
        <div className="mail-dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create folder'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function MoveMessage({
  folders,
  working,
  error,
  onClose,
  onMove,
}: {
  folders: MailFolder[];
  working: boolean;
  error: string;
  onClose: () => void;
  onMove: (destination: string) => void;
}) {
  const [destination, setDestination] = useState(folders[0]?.path || '');
  return (
    <Modal title="Move message" onClose={onClose}>
      <div className="mail-form">
        <Field label="Destination folder">
          <select value={destination} onChange={(e) => setDestination(e.target.value)}>
            {folders.map((f) => (
              <option key={f.path} value={f.path}>
                {folderLabel(f)}
              </option>
            ))}
          </select>
        </Field>
        {error && (
          <div className="notice danger" role="alert">
            {error}
          </div>
        )}
        <div className="mail-dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={working || !destination}
            onClick={() => onMove(destination)}
          >
            {working ? 'Moving…' : 'Move message'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

const splitAddresses = (value: string) => [
  ...new Set(
    value
      .split(/[;,\n]/)
      .map((a) => a.trim())
      .filter(Boolean),
  ),
];
const attachmentSize = (a: MailComposeAttachment) =>
  Math.floor((a.dataBase64.length * 3) / 4) -
  (a.dataBase64.endsWith('==') ? 2 : a.dataBase64.endsWith('=') ? 1 : 0);

function ComposeDialog({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby="mail-composer-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header>
        <div>
          <h2 id="mail-composer-title">{title}</h2>
          {description && <p>{description}</p>}
        </div>
        <Button variant="ghost" aria-label="Close composer" onClick={onClose}>
          <X size={20} />
        </Button>
      </header>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}

function Composer({
  api,
  status,
  draft,
  input,
  original,
  onClose,
  onSaved,
}: {
  api: MailApi;
  status: MailStatus;
  draft?: MailDraft;
  input?: MailDraftInput;
  original?: MailMessage;
  onClose: () => void;
  onSaved: () => void;
}) {
  const start = draft?.message ||
    input || { to: [], cc: [], bcc: [], subject: '', text: '', attachments: [] };
  const [data, setData] = useState<MailDraftInput>(start);
  const [to, setTo] = useState(start.to.join(', ')),
    [cc, setCc] = useState(start.cc.join(', ')),
    [bcc, setBcc] = useState(start.bcc.join(', '));
  const [extraRecipients, setExtraRecipients] = useState(!!start.cc.length || !!start.bcc.length);
  const [saved, setSaved] = useState<MailDraft | undefined>(draft);
  const [savedJson, setSavedJson] = useState(draft ? draftSnapshot(draft.message) : '');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [note, setNote] = useState(''),
    [closing, setClosing] = useState(false),
    [deleting, setDeleting] = useState(false);
  const [attempt, setAttempt] = useState<MailSendAttempt | null>(null);
  const [operationId, setOperationId] = useState(draft?.operationId || '');
  const [uncertain, setUncertain] = useState(!!draft?.operationId);
  const [originalAdded, setOriginalAdded] = useState(false);
  const current: MailDraftInput = {
    ...data,
    to: splitAddresses(to),
    cc: splitAddresses(cc),
    bcc: splitAddresses(bcc),
  };
  const dirty = draftSnapshot(current) !== savedJson;
  const bodyTooLarge =
    mailTextBytes(data.text) > MAIL_TEXT_MAX_BYTES ||
    mailTextBytes(data.html || '') > MAIL_HTML_MAX_BYTES;
  const locked = busy || !!operationId;
  const hasContent = !!(to || cc || bcc || data.subject || data.text || data.attachments.length);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty && hasContent && !operationId) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, hasContent, operationId]);
  const close = () => {
    if (busy) return;
    if (dirty && hasContent && !operationId) setClosing(true);
    else onClose();
  };
  const check = async (id = operationId) => {
    if (!id) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<{ attempt: MailSendAttempt }>('send/' + encodeURIComponent(id));
      if (!mounted.current) return;
      setAttempt(result.attempt);
      setUncertain(result.attempt.status === 'sending' || result.attempt.status === 'unknown');
    } catch (e) {
      if (!interrupted(e) && mounted.current) {
        setUncertain(true);
        setError(
          'The send outcome could not be confirmed. Your saved draft is retained. Check the status again before sending another copy.',
        );
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  useEffect(() => {
    if (draft?.operationId) void check(draft.operationId);
  }, []);
  const persist = async (): Promise<MailDraft> => {
    if (bodyTooLarge)
      throw new Error(
        'Shorten the message before saving or sending. The text limit is 200 KB and the formatting limit is 1 MB.',
      );
    const result = await api<{ draft: MailDraft }>('drafts/save', {
      ...(saved ? { id: saved.id, expectedVersion: saved.version } : {}),
      message: current,
    });
    if (!mounted.current) throw new DOMException('Composer closed.', 'AbortError');
    setSaved(result.draft);
    // The API derives plain text from sanitized HTML. Adopt its canonical draft
    // so saving formatting cannot leave a false unsaved-changes warning.
    setData(result.draft.message);
    setTo(result.draft.message.to.join(', '));
    setCc(result.draft.message.cc.join(', '));
    setBcc(result.draft.message.bcc.join(', '));
    setSavedJson(draftSnapshot(result.draft.message));
    onSaved();
    return result.draft;
  };
  const save = async (exit = false) => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      await persist();
      if (exit) onClose();
      else {
        setNote('Draft saved.');
        setClosing(false);
      }
    } catch (e) {
      if (!interrupted(e)) setError(messageOf(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const send = async () => {
    if (locked || !status.sendingEnabled) return;
    if (!current.to.length && !current.cc.length && !current.bcc.length) {
      setError('Add at least one recipient.');
      return;
    }
    if (
      [...current.to, ...current.cc, ...current.bcc].some(
        (a) => !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(a),
      )
    ) {
      setError('Enter email addresses separated by commas.');
      return;
    }
    setBusy(true);
    setError('');
    setNote('');
    let id = '';
    try {
      const prepared = await persist();
      id = crypto.randomUUID();
      setOperationId(id);
      setUncertain(true);
      const result = await api<{ attempt: MailSendAttempt }>('send', {
        draftId: prepared.id,
        expectedVersion: prepared.version,
        operationId: id,
      });
      if (!mounted.current) return;
      setAttempt(result.attempt);
      setUncertain(result.attempt.status === 'sending' || result.attempt.status === 'unknown');
      onSaved();
    } catch (e) {
      if (interrupted(e)) return;
      if (id) {
        setError(
          'The request ended before a send result was confirmed. We will check this attempt without sending it again.',
        );
        await check(id);
      } else setError(messageOf(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const addAttachments = async (files: { name: string; contentType: string; blob: Blob }[]) => {
    if (data.attachments.length + files.length > status.maxAttachments)
      throw new Error(`Add up to ${status.maxAttachments} attachments per email.`);
    if (files.some((f) => f.blob.size > status.maxAttachmentBytes))
      throw new Error(`Each attachment must be ${bytes(status.maxAttachmentBytes)} or smaller.`);
    if (
      data.attachments.reduce((sum, a) => sum + attachmentSize(a), 0) +
        files.reduce((sum, f) => sum + f.blob.size, 0) >
      status.maxTotalAttachmentBytes
    )
      throw new Error(
        `Attachments together must be ${bytes(status.maxTotalAttachmentBytes)} or smaller.`,
      );
    const added = await Promise.all(
      files.map(async (f) => ({
        name: f.name,
        contentType: f.contentType || 'application/octet-stream',
        dataBase64: await asBase64(f.blob),
      })),
    );
    if (mounted.current)
      setData((value) => ({ ...value, attachments: [...value.attachments, ...added] }));
  };
  const outcomeTitle =
    attempt?.status === 'accepted'
      ? 'Accepted by your mail server'
      : attempt?.status === 'partial'
        ? 'Accepted for some recipients'
        : attempt?.status === 'rejected'
          ? 'The server did not accept this message'
          : attempt?.status === 'sending'
            ? 'Submission is still being checked'
            : 'Send outcome needs checking';
  return (
    <ComposeDialog
      title={draft ? 'Continue draft' : 'Compose email'}
      description={status.address ? 'From ' + status.address : undefined}
      onClose={close}
    >
      <div className="mail-composer">
        {attempt || uncertain ? (
          <section
            className={'mail-send-result ' + (attempt?.status === 'accepted' ? 'accepted' : '')}
            aria-label="Email send status"
            aria-live="polite"
          >
            <h3>{outcomeTitle}</h3>
            <p>
              {attempt?.explanation ||
                'Checking whether the mail server accepted this message. This attempt will not be sent again automatically.'}
            </p>
            {attempt?.accepted.length ? (
              <p>
                <strong>Accepted:</strong> {attempt.accepted.join(', ')}
              </p>
            ) : null}
            {attempt?.rejected.length ? (
              <p>
                <strong>Not accepted:</strong> {attempt.rejected.join(', ')}
              </p>
            ) : null}
            {attempt?.status === 'accepted' || attempt?.status === 'partial' ? (
              <>
                <p className="small">
                  Server acceptance is not confirmation of delivery or reading.
                </p>
                <p className="small">
                  {attempt.sentCopy === 'saved'
                    ? 'A copy was saved in Sent.'
                    : attempt.sentCopy === 'failed'
                      ? 'The message was submitted, but its Sent-folder copy could not be saved. Do not resend it just to create a copy.'
                      : attempt.sentCopy === 'unknown'
                        ? 'The Sent-folder copy could not be confirmed. Check Sent before taking further action.'
                        : 'No Sent-folder copy has been confirmed.'}
                </p>
              </>
            ) : null}
            <div className="inline-actions">
              {attempt?.status === 'rejected' && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    setOperationId('');
                    setAttempt(null);
                    setUncertain(false);
                    setError('');
                    setNote(
                      'The server confirmed that no recipients were accepted. You can edit this draft, then choose Send email again.',
                    );
                  }}
                >
                  Edit rejected draft
                </Button>
              )}
              <Button disabled={busy} onClick={() => void check()}>
                <RefreshCw size={16} />
                Check send status
              </Button>
              <Button onClick={onClose} disabled={busy}>
                Close composer
              </Button>
            </div>
          </section>
        ) : null}
        {error && (
          <div className="notice danger" role="alert">
            {error}
          </div>
        )}
        {note && (
          <div className="notice good" role="status">
            {note}
          </div>
        )}
        <div className="mail-recipient-row">
          <Field label="To">
            <input
              aria-label="To"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="Email addresses, separated by commas"
              disabled={locked}
            />
          </Field>
          <Button
            variant="ghost"
            small
            onClick={() => setExtraRecipients((v) => !v)}
            aria-expanded={extraRecipients}
          >
            Cc / Bcc
          </Button>
        </div>
        {extraRecipients && (
          <>
            <Field label="Cc">
              <input
                aria-label="Cc"
                value={cc}
                onChange={(e) => setCc(e.target.value)}
                disabled={locked}
              />
            </Field>
            <Field label="Bcc" hint="Bcc recipients are hidden from other recipients.">
              <input
                aria-label="Bcc"
                value={bcc}
                onChange={(e) => setBcc(e.target.value)}
                disabled={locked}
              />
            </Field>
          </>
        )}
        <Field label="Subject">
          <input
            aria-label="Subject"
            value={data.subject}
            maxLength={255}
            onChange={(e) => setData((value) => ({ ...value, subject: e.target.value }))}
            disabled={locked}
          />
        </Field>
        <Suspense
          fallback={
            <div className="mail-loading" role="status">
              Loading message editor…
            </div>
          }
        >
          <MailEditor
            value={data}
            onChange={(body) => setData((value) => ({ ...value, ...body }))}
            disabled={locked}
            invalid={bodyTooLarge}
          />
        </Suspense>
        {bodyTooLarge && (
          <p id="mail-body-limit" className="notice danger" role="alert">
            Message is too long to save or send. Shorten the text to fit the 200 KB text limit and 1
            MB formatting limit. Your text is still here to edit.
          </p>
        )}
        {original && !originalAdded && (
          <div className="mail-original-files">
            <p>
              {original.attachments.length} original attachment
              {original.attachments.length === 1 ? '' : 's'} available to add to this forward.
            </p>
            <Button
              small
              disabled={locked}
              onClick={async () => {
                setBusy(true);
                setError('');
                try {
                  if (
                    original.attachments.length + data.attachments.length > status.maxAttachments ||
                    original.attachments.some((a) => a.size > status.maxAttachmentBytes) ||
                    original.attachments.reduce((sum, a) => sum + a.size, 0) >
                      status.maxTotalAttachmentBytes
                  )
                    throw new Error(
                      'The original attachments exceed this mailbox’s sending limits. Download and choose the files you need.',
                    );
                  const files: { name: string; contentType: string; blob: Blob }[] = [];
                  for (const a of original.attachments) {
                    if (!mounted.current) return;
                    files.push({
                      name: a.name,
                      contentType: a.contentType,
                      blob: await attachmentBlob(api, original.reference, a.id),
                    });
                  }
                  await addAttachments(files);
                  setOriginalAdded(true);
                } catch (e) {
                  if (!interrupted(e)) setError(messageOf(e));
                } finally {
                  if (mounted.current) setBusy(false);
                }
              }}
            >
              <Paperclip size={16} />
              Add original attachments
            </Button>
          </div>
        )}
        <div className="mail-compose-attachments">
          {data.attachments.map((a, index) => (
            <div key={index}>
              <Paperclip size={17} />
              <span>
                <strong>{a.name}</strong>
                <small>{bytes(attachmentSize(a))}</small>
              </span>
              <Button
                variant="ghost"
                small
                aria-label={'Remove ' + a.name}
                disabled={locked}
                onClick={() =>
                  setData((value) => ({
                    ...value,
                    attachments: value.attachments.filter((_, i) => i !== index),
                  }))
                }
              >
                <X size={16} />
              </Button>
            </div>
          ))}
        </div>
        <label className={'mail-attach-button button secondary ' + (locked ? 'disabled' : '')}>
          <Paperclip size={17} />
          Add attachments
          <input
            className="sr-only"
            aria-label="Add attachments"
            type="file"
            multiple
            disabled={locked}
            onChange={async (e) => {
              const files = Array.from(e.target.files || []);
              e.target.value = '';
              if (!files.length) return;
              setBusy(true);
              setError('');
              try {
                await addAttachments(
                  files.map((file) => ({ name: file.name, contentType: file.type, blob: file })),
                );
              } catch (err) {
                if (!interrupted(err)) setError(messageOf(err));
              } finally {
                if (mounted.current) setBusy(false);
              }
            }}
          />
        </label>
        <p className="small muted">
          Up to {status.maxAttachments} attachments · {bytes(status.maxAttachmentBytes)} each ·{' '}
          {bytes(status.maxTotalAttachmentBytes)} total
        </p>
        {!status.sendingEnabled && (
          <div className="notice">
            Sending is not enabled yet. Save this draft to keep it for later.
          </div>
        )}
        {closing && (
          <div className="mail-close-confirm" role="group" aria-label="Unsaved email changes">
            <h3>Keep your changes?</h3>
            <p>Your latest edits have not been saved.</p>
            <div className="inline-actions">
              <Button disabled={busy} onClick={() => setClosing(false)}>
                Keep writing
              </Button>
              <Button disabled={busy} onClick={onClose}>
                Discard changes
              </Button>
              <Button
                variant="primary"
                disabled={busy || bodyTooLarge}
                onClick={() => void save(true)}
              >
                Save and close
              </Button>
            </div>
          </div>
        )}
        {deleting && saved && (
          <div className="mail-close-confirm" role="group" aria-label="Delete saved draft">
            <h3>Delete this saved draft?</h3>
            <div className="inline-actions">
              <Button disabled={busy} onClick={() => setDeleting(false)}>
                Keep draft
              </Button>
              <Button
                variant="danger"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError('');
                  try {
                    await api('drafts/' + encodeURIComponent(saved.id) + '/delete', {
                      expectedVersion: saved.version,
                    });
                    onSaved();
                    onClose();
                  } catch (e) {
                    if (!interrupted(e)) setError(messageOf(e));
                  } finally {
                    if (mounted.current) setBusy(false);
                  }
                }}
              >
                Delete draft
              </Button>
            </div>
          </div>
        )}
        <div className="mail-composer-footer">
          <span className="small muted">
            {operationId
              ? 'Send attempt recorded'
              : saved
                ? dirty
                  ? 'Unsaved changes'
                  : 'Draft saved in AMF'
                : 'Not saved yet'}
          </span>
          <div>
            {saved &&
              (!operationId ||
                (attempt && ['accepted', 'partial', 'rejected'].includes(attempt.status))) && (
                <Button
                  variant="ghost"
                  aria-label="Delete draft"
                  disabled={busy}
                  onClick={() => setDeleting(true)}
                >
                  <Trash2 size={17} />
                </Button>
              )}
            <Button disabled={locked || bodyTooLarge} onClick={() => void save()}>
              <FileText size={17} />
              Save draft
            </Button>
            <Button
              variant="primary"
              disabled={locked || bodyTooLarge || !status.sendingEnabled}
              onClick={() => void send()}
            >
              {busy ? <LoaderCircle size={17} className="spin" /> : <Send size={17} />}Send email
            </Button>
          </div>
        </div>
      </div>
    </ComposeDialog>
  );
}
