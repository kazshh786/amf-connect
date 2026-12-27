import { useCallback, useEffect, useRef, useState } from 'react';
import type { AccountAdmin, Role } from '@amf/contracts';
import { Mail, Plus, RefreshCw, ShieldCheck, UserCog } from 'lucide-react';
import {
  Badge,
  Button,
  Empty,
  Field,
  Form,
  GroupChecks,
  Heading,
  Panel,
  Warning,
  display,
  initials,
  text,
  uid,
  values,
  type ViewProps,
} from './ui';

export default function Accounts(p: ViewProps) {
  const [accounts, setAccounts] = useState<AccountAdmin[]>([]);
  const [invitations, setInvitations] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('active');
  const active = useRef(true);
  const request = useRef(0);
  const reload = useCallback(async () => {
    const id = ++request.current;
    try {
      const result = await p.client.accounts();
      if (!active.current || id !== request.current) return;
      setAccounts(result.accounts);
      setInvitations(result.invitationsEnabled);
      setError('');
    } catch (e) {
      if (active.current && id === request.current)
        setError(e instanceof Error ? e.message : 'Could not load accounts.');
    } finally {
      if (active.current && id === request.current) setLoading(false);
    }
  }, [p.client]);
  useEffect(() => {
    active.current = true;
    void reload();
    return () => {
      active.current = false;
      request.current += 1;
    };
  }, [reload]);
  const save = async (account: AccountAdmin, version?: number) => {
    await p.client.saveAccount(account, version);
    if (!active.current) return;
    await reload();
    if (!active.current) return;
    await p.refresh();
    if (active.current) p.close();
  };
  const edit = (account?: AccountAdmin) =>
    p.open(
      account ? 'Manage account' : 'Create a Madrassa account',
      <AccountForm p={p} account={account} save={save} />,
    );
  const list = accounts.filter(
    (a) =>
      (filter === 'all' || a.active === (filter === 'active')) &&
      `${a.name} ${a.email}`.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <>
      <Heading
        title="People & account access"
        description="Give each person the right workspace. An administrator can also teach."
        actions={
          <Button variant="primary" onClick={() => edit()}>
            <Plus size={16} /> Create account
          </Button>
        }
      />
      <div className="filter-row">
        <input
          className="search-input"
          aria-label="Search accounts"
          placeholder="Search by name or email…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="tabs">
          {['active', 'archived', 'all'].map((f) => (
            <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
              {display(f)}
            </button>
          ))}
        </div>
      </div>
      {error && (
        <div className="notice danger" role="alert">
          {error}
          <Button small onClick={reload}>
            Try again
          </Button>
        </div>
      )}
      <Panel
        title="Madrassa accounts"
        description="Class and family access is enforced by each account’s permissions."
        action={
          <Button small onClick={reload}>
            <RefreshCw size={14} /> Refresh
          </Button>
        }
      >
        {loading ? (
          <div className="panel-body">Loading accounts…</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Workspaces</th>
                  <th>Access</th>
                  <th>Invitation</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <div className="person">
                        <span className="avatar">{initials(a.name)}</span>
                        <div>
                          <b>{a.name}</b>
                          <small>{a.email}</small>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="subject-tags">
                        {a.roles.map((r) => (
                          <span key={r} className="pill">
                            {display(r)}
                          </span>
                        ))}
                        {!a.active && <Badge value="inactive">Archived</Badge>}
                      </div>
                    </td>
                    <td>
                      {a.allClasses
                        ? 'All teaching groups'
                        : a.groupIds.length
                          ? `${a.groupIds.length} teaching groups`
                          : a.roles.includes('parent')
                            ? 'Linked children'
                            : 'No groups assigned'}
                    </td>
                    <td>
                      <Badge value={a.invitationStatus || (a.authSubject ? 'active' : 'not_sent')}>
                        {a.authSubject
                          ? 'Account linked'
                          : display(a.invitationStatus || 'not_sent')}
                      </Badge>
                    </td>
                    <td>
                      <div className="inline-actions">
                        <Button small onClick={() => edit(a)}>
                          <UserCog size={14} /> Manage
                        </Button>
                        {invitations &&
                          a.active &&
                          !a.authSubject &&
                          (!a.invitationStatus ||
                            ['not_sent', 'failed'].includes(a.invitationStatus)) && (
                            <Button
                              small
                              onClick={() =>
                                p.open(
                                  p.config.demo
                                    ? 'Preview account invitation'
                                    : 'Invite to AMF Connect',
                                  <Form
                                    saveLabel={
                                      p.config.demo
                                        ? 'Preview invitation'
                                        : 'Send account invitation'
                                    }
                                    onSave={async () => {
                                      await p.client.inviteAccount(a.id, a.version);
                                      if (!active.current) return;
                                      await reload();
                                      if (active.current) p.close();
                                    }}
                                  >
                                    <p>
                                      {p.config.demo
                                        ? 'Preview an invitation addressed to'
                                        : 'Send a secure account invitation to'}{' '}
                                      <strong>{a.email}</strong> for <strong>{a.name}</strong>?
                                    </p>
                                    {p.config.demo && (
                                      <Warning>
                                        This is a demonstration preview. No invitation email will be
                                        sent.
                                      </Warning>
                                    )}
                                    <p className="muted">
                                      {p.config.demo
                                        ? 'In a live environment, an invited person can'
                                        : 'They will be able to'}{' '}
                                      set their password and access the{' '}
                                      {a.roles.map(display).join(' and ')} workspace
                                      {a.roles.length === 1 ? '' : 's'}.
                                    </p>
                                    {a.invitationError && (
                                      <Warning>
                                        The previous attempt could not be completed. This action
                                        will request a new invitation.
                                      </Warning>
                                    )}
                                  </Form>,
                                )
                              }
                            >
                              <Mail size={14} /> {p.config.demo ? 'Preview invitation' : 'Invite'}
                            </Button>
                          )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!list.length && <Empty title="No accounts in this view" />}
          </div>
        )}
      </Panel>
      {!invitations && (
        <Warning>
          {p.config.demo
            ? 'Demo accounts can be created and managed here. Real account invitations are disabled in this demonstration.'
            : 'Secure email invitations are not enabled for this environment yet. Accounts can be prepared now; verified users can be linked by administration.'}
        </Warning>
      )}
    </>
  );
}

export function StaffAccountForm({ p }: { p: ViewProps }) {
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return (
    <div className="stack">
      <Warning>
        Creating a teacher account also adds a staff profile. Review their responsibilities,
        teaching approvals and safeguarding in Staff & cover before assigning duties. Invitations
        are a separate action in Accounts.
      </Warning>
      <AccountForm
        p={p}
        initialRoles={['teacher']}
        save={async (account, version) => {
          await p.client.saveAccount(account, version);
          if (!active.current) return;
          await p.refresh();
          if (active.current) p.close();
        }}
      />
    </div>
  );
}

function AccountForm({
  p,
  account,
  save,
  initialRoles = [],
}: {
  p: ViewProps;
  account?: AccountAdmin;
  save: (account: AccountAdmin, version?: number) => Promise<void>;
  initialRoles?: Role[];
}) {
  const roles = account?.roles || initialRoles;
  const [admin, setAdmin] = useState(roles.includes('admin'));
  const [teacher, setTeacher] = useState(roles.includes('teacher'));
  return (
    <Form
      saveLabel={account ? 'Save account' : 'Create account'}
      onSave={async (fd) => {
        const roles = values(fd, 'roles') as Role[];
        if (!roles.length) throw new Error('Choose at least one workspace.');
        const authSubject = text(fd, 'authSubject');
        if (
          authSubject &&
          !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
            authSubject,
          )
        )
          throw new Error('Enter a valid verified Supabase account ID.');
        await save(
          {
            ...account,
            id: account?.id || uid(),
            name: text(fd, 'name'),
            email: text(fd, 'email'),
            roles,
            allClasses: roles.includes('admin'),
            groupIds: values(fd, 'groupIds'),
            active: fd.has('active'),
            authSubject: authSubject || undefined,
            version: account?.version || 0,
          },
          account?.version,
        );
      }}
    >
      <div className="form-grid">
        <Field label="Full name">
          <input name="name" required defaultValue={account?.name} maxLength={160} />
        </Field>
        <Field label="Email address">
          <input name="email" type="email" required defaultValue={account?.email} />
        </Field>
      </div>
      <fieldset>
        <legend>Workspaces</legend>
        <p className="small muted">
          Select every role this person needs. A person uses one account to switch between their
          workspaces.
        </p>
        <div className="inline-actions">
          {(['admin', 'teacher', 'parent'] as Role[]).map((r) => (
            <label className="checkbox" key={r}>
              <input
                name="roles"
                type="checkbox"
                value={r}
                defaultChecked={roles.includes(r)}
                onChange={
                  r === 'admin'
                    ? (e) => setAdmin(e.target.checked)
                    : r === 'teacher'
                      ? (e) => setTeacher(e.target.checked)
                      : undefined
                }
              />
              {display(r)}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="checkbox">
        <input name="allClasses" type="checkbox" checked={admin} disabled /> Access all teaching
        groups (administrators)
      </label>
      {admin && (
        <Warning>
          Administrators can manage the Madrassa and access all classes. Administrator sign-in may
          require an authenticator code.
        </Warning>
      )}
      {teacher && !admin && <GroupChecks data={p.data} selected={account?.groupIds} />}
      <p className="small muted">
        Parents see children linked to their account in Students. Teacher approvals and staff
        safeguarding records are managed in Staff & cover.
      </p>
      <label className="checkbox">
        <input name="active" type="checkbox" defaultChecked={account?.active ?? true} />
        Active account
      </label>
      {account && (
        <p className="small muted">
          Clear Active account to archive access. Existing learning and attendance records remain
          linked.
        </p>
      )}
      <details className="advanced-settings">
        <summary>
          <ShieldCheck size={15} /> Link an existing verified account
        </summary>
        <Field
          label="Supabase account ID"
          hint="For an existing verified user only. Leave blank to use the separate invitation action."
        >
          <input
            name="authSubject"
            defaultValue={account?.authSubject || ''}
            spellCheck={false}
            autoComplete="off"
            placeholder="Verified authentication user ID"
          />
        </Field>
      </details>
    </Form>
  );
}
