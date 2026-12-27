import React, { useState } from 'react';
import { SessionLessonPlans } from './Curriculum';
import {
  ArrowRight,
  Plus,
  Wallet,
  CheckCheck,
  Clock3,
  Mail,
  Send,
  Bell,
  MessageCircle,
  Download,
  BookOpen,
  FilePenLine,
  CalendarDays,
  ExternalLink,
  CheckCircle2,
  Users,
  HeartHandshake,
} from 'lucide-react';
import type {
  Announcement,
  Assessment,
  Invoice,
  LeaveRequest,
  Lesson,
  Page,
  Staff,
  Student,
  Thread,
} from '@amf/contracts';
import {
  Agenda,
  Badge,
  Button,
  Empty,
  Field,
  Form,
  GroupChecks,
  Heading,
  Metric,
  Panel,
  SessionSelect,
  Warning,
  dateText,
  display,
  initials,
  money,
  text,
  today,
  uid,
  values,
  type ViewProps,
} from './ui';
const groupName = (p: ViewProps, id: string) => {
  const g = p.data.groups.find((g) => g.id === id);
  return `${p.data.subjects.find((s) => s.id === g?.subjectId)?.name || ''} ${g?.name || ''}`.trim();
};
const studentName = (p: ViewProps, id: string) =>
  p.data.students.find((s) => s.id === id)?.name || 'Student';
const balance = (invoice: Invoice) =>
  invoice.amountPence - invoice.payments.reduce((n, p) => n + p.amountPence, 0);
export function Finance(p: ViewProps) {
  const [filter, setFilter] = useState('all');
  const expected = p.data.invoices.reduce((n, i) => n + i.amountPence, 0);
  const paid = p.data.invoices.reduce(
    (n, i) => n + i.payments.reduce((v, p) => v + p.amountPence, 0),
    0,
  );
  const list = p.data.invoices.filter(
    (i) => filter === 'all' || (filter === 'paid' ? balance(i) <= 0 : balance(i) > 0),
  );
  return (
    <>
      <Heading
        title={p.role === 'parent' ? 'Fees & payments' : 'Finance, with a clear picture'}
        description={
          p.role === 'parent'
            ? 'Your family’s Madrassa fees and payment history.'
            : 'Track fees, record money received and see what is outstanding.'
        }
        actions={
          p.role === 'admin' ? (
            <Button
              variant="primary"
              onClick={() => p.open('Create invoice', <InvoiceForm p={p} />)}
            >
              <Plus size={16} /> Create invoice
            </Button>
          ) : undefined
        }
      />
      <div className="metrics three">
        <Metric
          label="Total fees"
          value={money(expected)}
          detail="All recorded invoices"
          icon={Wallet}
        />
        <Metric
          label="Received"
          value={money(paid)}
          detail="Recorded payments"
          tone="green"
          icon={CheckCheck}
        />
        <Metric
          label="Outstanding"
          value={money(expected - paid)}
          detail="Remaining balance"
          icon={Clock3}
          tone="amber"
        />
      </div>
      <div className="tabs">
        {['all', 'outstanding', 'paid'].map((f) => (
          <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
            {display(f)}
          </button>
        ))}
      </div>
      <Panel title="Invoices" description="Amounts are recorded in GBP.">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Student / description</th>
                <th>Due</th>
                <th>Total</th>
                <th>Balance</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((i) => (
                <tr key={i.id}>
                  <td>
                    <b>{studentName(p, i.studentId)}</b>
                    <small>{i.description}</small>
                  </td>
                  <td>{dateText(i.dueDate, true)}</td>
                  <td>{money(i.amountPence)}</td>
                  <td>{money(balance(i))}</td>
                  <td>
                    <Badge
                      value={
                        balance(i) <= 0 ? 'paid' : i.dueDate < today() ? 'overdue' : 'outstanding'
                      }
                    />
                  </td>
                  <td>
                    <Button
                      small
                      onClick={() => p.open('Invoice details', <InvoiceDetail p={p} invoice={i} />)}
                    >
                      View invoice <ArrowRight size={14} />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!list.length && <Empty title="No invoices in this view" />}
      </Panel>
      {p.role === 'parent' && (
        <Warning>
          Payments shown here are recorded by the Madrassa. To arrange a payment, contact{' '}
          {p.data.settings.contactEmail || 'the administration team'}.
        </Warning>
      )}
    </>
  );
}
function InvoiceForm({ p, invoice }: { p: ViewProps; invoice?: Invoice }) {
  return (
    <Form
      saveLabel={invoice ? 'Save invoice' : 'Create invoice'}
      onSave={async (fd) => {
        const amount = Math.round(Number(text(fd, 'amount')) * 100);
        if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter a positive amount.');
        const next: Invoice = {
          id: invoice?.id || uid(),
          studentId: text(fd, 'studentId'),
          description: text(fd, 'description'),
          amountPence: amount,
          dueDate: text(fd, 'dueDate'),
          payments: invoice?.payments || [],
        };
        if (await p.commit({ type: 'invoice.save', invoice: next }, 'Invoice saved.')) p.close();
      }}
    >
      <div className="form-grid">
        <Field label="Student" full>
          <select name="studentId" required defaultValue={invoice?.studentId || ''}>
            <option value="">Select a student</option>
            {p.data.students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Description" full>
          <input
            name="description"
            required
            defaultValue={invoice?.description || 'Madrassa fees'}
            maxLength={200}
          />
        </Field>
        <Field label="Amount (£)">
          <input
            name="amount"
            type="number"
            min="0.01"
            step="0.01"
            required
            defaultValue={invoice ? (invoice.amountPence / 100).toFixed(2) : ''}
          />
        </Field>
        <Field label="Due date">
          <input name="dueDate" type="date" required defaultValue={invoice?.dueDate || today()} />
        </Field>
      </div>
    </Form>
  );
}
function InvoiceDetail({ p, invoice }: { p: ViewProps; invoice: Invoice }) {
  return (
    <div className="stack">
      <div className="invoice-summary">
        <div>
          <span className="eyebrow">{studentName(p, invoice.studentId)}</span>
          <h3>{invoice.description}</h3>
          <p>Due {dateText(invoice.dueDate)}</p>
        </div>
        <strong>{money(invoice.amountPence)}</strong>
      </div>
      <div className="stat-row">
        <b>Outstanding balance</b>
        <b>{money(balance(invoice))}</b>
      </div>
      <h3>Payment history</h3>
      {invoice.payments.length ? (
        invoice.payments.map((payment) => (
          <div className="list-item" key={payment.id}>
            <b>
              {money(payment.amountPence)} · {display(payment.method)}
            </b>
            <p>
              {payment.date} · {payment.reference || 'No reference'}
            </p>
          </div>
        ))
      ) : (
        <p className="muted">No payments recorded yet.</p>
      )}
      {p.role === 'admin' && (
        <div className="inline-actions">
          <Button onClick={() => p.open('Edit invoice', <InvoiceForm p={p} invoice={invoice} />)}>
            Edit invoice
          </Button>
          <Button
            variant="primary"
            disabled={balance(invoice) <= 0}
            onClick={() =>
              p.open(
                'Record a received payment',
                <Form
                  saveLabel="Record payment"
                  onSave={async (fd) => {
                    const amount = Math.round(Number(text(fd, 'amount')) * 100);
                    if (amount <= 0 || amount > balance(invoice))
                      throw new Error(
                        'The payment must be positive and cannot exceed the outstanding balance.',
                      );
                    if (
                      await p.commit(
                        {
                          type: 'payment.record',
                          invoiceId: invoice.id,
                          payment: {
                            id: uid(),
                            amountPence: amount,
                            method: text(fd, 'method') as 'cash' | 'bank' | 'card',
                            date: text(fd, 'date'),
                            reference: text(fd, 'reference'),
                          },
                        },
                        'Payment recorded.',
                      )
                    )
                      p.close();
                  }}
                >
                  <Warning>
                    This records a payment already received. It does not charge a bank account or
                    card.
                  </Warning>
                  <div className="form-grid">
                    <Field label="Amount received (£)">
                      <input
                        name="amount"
                        type="number"
                        step="0.01"
                        min="0.01"
                        max={(balance(invoice) / 100).toFixed(2)}
                        defaultValue={(balance(invoice) / 100).toFixed(2)}
                        required
                      />
                    </Field>
                    <Field label="Method">
                      <select name="method">
                        <option value="bank">Bank transfer</option>
                        <option value="cash">Cash</option>
                        <option value="card">Card payment received elsewhere</option>
                      </select>
                    </Field>
                    <Field label="Received on">
                      <input
                        name="date"
                        type="date"
                        defaultValue={today()}
                        max={today()}
                        required
                      />
                    </Field>
                    <Field label="Reference">
                      <input name="reference" placeholder="Receipt or bank reference" required />
                    </Field>
                  </div>
                </Form>,
              )
            }
          >
            <Plus size={15} /> Record payment
          </Button>
        </div>
      )}
    </div>
  );
}
export function Communications(p: ViewProps) {
  const [filter, setFilter] = useState('all');
  const admin = p.role === 'admin';
  const items = p.data.announcements.filter((a) => filter === 'all' || a.status === filter);
  return (
    <>
      <Heading
        title={admin ? 'Keep your community connected' : 'Madrassa announcements'}
        description={
          admin
            ? 'One update. The right families and staff. Clear follow-through.'
            : 'The updates and important notices for your family.'
        }
        actions={
          admin ? (
            <Button
              variant="primary"
              onClick={() => p.open('Create an announcement', <AnnouncementForm p={p} />)}
            >
              <Plus size={16} /> Create update
            </Button>
          ) : undefined
        }
      />
      {admin && (
        <>
          <div className="metrics three">
            <Metric
              label="Published updates"
              value={p.data.announcements.filter((a) => a.status === 'published').length}
              detail="In the community inbox"
              icon={Mail}
            />
            <Metric
              label="Drafts"
              value={p.data.announcements.filter((a) => a.status === 'draft').length}
              detail="Ready when you are"
              icon={FilePenLine}
            />
            <Metric
              label="Delivery queue"
              value={p.data.deliveries.filter((d) => d.status === 'queued').length}
              detail={`${p.data.deliveries.filter((d) => d.status === 'preview').length} preview-only deliveries`}
              icon={Send}
            />
          </div>
          <div className="tabs">
            {['all', 'draft', 'published'].map((f) => (
              <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
                {display(f)}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="announcement-grid">
        {items.map((a) => (
          <article className="announcement-card" key={a.id}>
            <div className="inline-actions">
              <Badge value={a.status} />
              <span className="muted small">
                {a.publishedAt
                  ? new Date(a.publishedAt).toLocaleDateString('en-GB', {
                      timeZone: 'Europe/London',
                    })
                  : 'Draft update'}
              </span>
            </div>
            <h2>{a.title}</h2>
            <p className="preserve-lines">{a.body}</p>
            <div className="announcement-foot">
              <div className="subject-tags">
                {admin &&
                  a.channels.map((c) => (
                    <span className="pill" key={c}>
                      {display(c)}
                    </span>
                  ))}
                {a.requiresAcknowledgement && (
                  <span className="pill">Acknowledgement requested</span>
                )}
              </div>
              <div className="inline-actions">
                {admin ? (
                  <>
                    <Button
                      small
                      onClick={() =>
                        p.open(
                          a.status === 'published' ? 'Create a follow-up' : 'Edit announcement',
                          <AnnouncementForm
                            p={p}
                            announcement={
                              a.status === 'published'
                                ? { ...a, id: uid(), status: 'draft', acknowledgedBy: [] }
                                : a
                            }
                          />,
                        )
                      }
                    >
                      {a.status === 'published' ? 'Create follow-up' : 'Edit'}
                    </Button>
                    {a.status === 'draft' && (
                      <Button
                        small
                        variant="primary"
                        disabled={p.busy}
                        onClick={() =>
                          p.commit(
                            { type: 'announcement.publish', announcementId: a.id },
                            'Announcement published. Check the delivery status for each channel.',
                          )
                        }
                      >
                        <Send size={14} /> Publish
                      </Button>
                    )}
                    <Button
                      small
                      onClick={() =>
                        p.open('Communication delivery', <DeliveryList p={p} id={a.id} />)
                      }
                    >
                      Delivery details
                    </Button>
                  </>
                ) : a.requiresAcknowledgement ? (
                  <Button
                    small
                    variant={a.acknowledgedBy.includes(p.data.actor.id) ? 'secondary' : 'primary'}
                    disabled={a.acknowledgedBy.includes(p.data.actor.id) || p.busy}
                    onClick={() =>
                      p.commit(
                        { type: 'announcement.acknowledge', announcementId: a.id },
                        'Thank you. Your acknowledgement is recorded.',
                      )
                    }
                  >
                    <CheckCheck size={15} />
                    {a.acknowledgedBy.includes(p.data.actor.id)
                      ? 'Acknowledged'
                      : 'I have read this'}
                  </Button>
                ) : null}
              </div>
            </div>
          </article>
        ))}
      </div>
      {!items.length && (
        <Empty
          title="No announcements yet"
          description={
            admin
              ? 'Create your first update for parents or staff.'
              : 'New updates will appear here when they are published.'
          }
        />
      )}
    </>
  );
}
function AnnouncementForm({ p, announcement: a }: { p: ViewProps; announcement?: Announcement }) {
  const [audience, setAudience] = useState(a?.audience.type || 'parents');
  return (
    <Form
      saveLabel="Save draft"
      onSave={async (fd) => {
        const channels = values(fd, 'channels') as Announcement['channels'];
        if (!channels.length) throw new Error('Choose at least one delivery channel.');
        const announcement: Announcement = {
          id: a?.id || uid(),
          title: text(fd, 'title'),
          body: text(fd, 'body'),
          audience: {
            type: text(fd, 'audience') as Announcement['audience']['type'],
            groupIds: values(fd, 'groupIds'),
          },
          channels,
          requiresAcknowledgement: fd.has('ack'),
          category: text(fd, 'category') as 'service' | 'marketing',
          status: 'draft',
          acknowledgedBy: a?.acknowledgedBy || [],
        };
        if (
          await p.commit(
            { type: 'announcement.save', announcement },
            'Draft saved. Nothing has been sent.',
          )
        )
          p.close();
      }}
    >
      <div className="form-grid">
        <Field label="Audience">
          <select
            name="audience"
            value={audience}
            onChange={(e) => setAudience(e.target.value as typeof audience)}
          >
            <option value="parents">All parents</option>
            <option value="staff">All staff</option>
            <option value="everyone">Parents and staff</option>
            <option value="groups">Selected groups</option>
          </select>
        </Field>
        <Field label="Message purpose">
          <select name="category" defaultValue={a?.category || 'service'}>
            <option value="service">Madrassa service update</option>
            <option value="marketing">Optional promotional update</option>
          </select>
        </Field>
        <Field label="Subject" full>
          <input
            name="title"
            required
            defaultValue={a?.title}
            placeholder="A quick update about this Sunday"
            maxLength={200}
          />
        </Field>
        <Field label="Your message" full>
          <textarea
            name="body"
            rows={8}
            required
            defaultValue={a?.body}
            placeholder="Assalamu Alaikum…"
            maxLength={10000}
          />
        </Field>
      </div>
      {audience === 'groups' && <GroupChecks data={p.data} selected={a?.audience.groupIds} />}
      <fieldset>
        <legend>Delivery channels</legend>
        <div className="inline-actions">
          {(['inapp', 'email', 'push'] as const).map((c) => (
            <label className="checkbox" key={c}>
              <input
                name="channels"
                type="checkbox"
                value={c}
                defaultChecked={a ? a.channels.includes(c) : c === 'inapp'}
              />
              {c === 'inapp' ? 'In-app announcement' : display(c)}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="checkbox">
        <input type="checkbox" name="ack" defaultChecked={a?.requiresAcknowledgement} />
        Ask recipients to acknowledge this update
      </label>
      <Warning>
        External email and push delivery depends on configured providers and recipient preferences.
        Preview records are never reported as sent.
      </Warning>
    </Form>
  );
}
function DeliveryList({ p, id }: { p: ViewProps; id: string }) {
  const rows = p.data.deliveries.filter((d) => d.announcementId === id);
  return (
    <div className="stack">
      <Warning>
        “Sent” records provider acceptance. An acknowledgement is the recipient’s explicit
        confirmation that they read the notice.
      </Warning>
      {rows.length ? (
        rows.map((d) => (
          <div className="list-item" key={d.id}>
            <div className="stat-row">
              <b>
                {p.data.accounts?.find((a) => a.id === d.recipientId)?.name || 'Recipient'} ·{' '}
                {display(d.channel)}
              </b>
              <Badge value={d.status} />
            </div>
            {d.error && <p>{d.error}</p>}
            <small>
              {d.attempts} attempts ·{' '}
              {new Date(d.createdAt).toLocaleString('en-GB', { timeZone: 'Europe/London' })}
            </small>
          </div>
        ))
      ) : (
        <Empty
          title="No delivery records yet"
          description="Publish the announcement to create delivery records."
        />
      )}
    </div>
  );
}
export function Learning(p: ViewProps) {
  const [tab, setTab] = useState('Lessons');
  const [groupId, setGroupId] = useState('all');
  const canEdit = p.role !== 'parent';
  return (
    <>
      <Heading
        title={p.role === 'parent' ? 'Learning & progress' : 'Teaching, with a little more clarity'}
        description="Lesson plans, homework and feedback across the three subjects."
        actions={
          canEdit ? (
            <>
              <Button onClick={() => p.open('Record assessment', <AssessmentForm p={p} />)}>
                <CheckCheck size={16} /> Record assessment
              </Button>
              <Button
                variant="primary"
                onClick={() => p.open('New lesson plan', <LessonForm p={p} />)}
              >
                <Plus size={16} /> New lesson
              </Button>
            </>
          ) : undefined
        }
      />
      <div className="filter-row">
        <div className="tabs">
          {['Lessons', 'Assessments'].map((t) => (
            <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>
        <select
          aria-label="Filter teaching group"
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
        >
          <option value="all">All teaching groups</option>
          {p.data.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {groupName(p, g.id)}
            </option>
          ))}
        </select>
      </div>
      {tab === 'Lessons' ? (
        <div className="lesson-grid">
          {p.data.lessons
            .filter((l) => groupId === 'all' || l.groupId === groupId)
            .map((l) => (
              <Panel
                key={l.id}
                title={l.title}
                description={groupName(p, l.groupId)}
                action={<Badge value={l.published ? 'published' : 'draft'} />}
              >
                <div className="panel-body stack">
                  <p className="preserve-lines">{l.content}</p>
                  {l.homework && (
                    <div className="homework-box">
                      <span className="eyebrow">At home</span>
                      <p className="preserve-lines">{l.homework}</p>
                      {l.dueDate && <small>Due {dateText(l.dueDate, true)}</small>}
                    </div>
                  )}
                  {canEdit && (
                    <Button
                      small
                      onClick={() => p.open('Edit lesson plan', <LessonForm p={p} lesson={l} />)}
                    >
                      Edit lesson <FilePenLine size={14} />
                    </Button>
                  )}
                </div>
              </Panel>
            ))}
        </div>
      ) : (
        <Panel title="Assessments & feedback">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Assessment / group</th>
                  <th>Score</th>
                  <th>Feedback</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {p.data.assessments
                  .filter((a) => groupId === 'all' || a.groupId === groupId)
                  .map((a) => (
                    <tr key={a.id}>
                      <td>
                        <b>{studentName(p, a.studentId)}</b>
                        <small>{a.date}</small>
                      </td>
                      <td>
                        {a.title}
                        <small>{groupName(p, a.groupId)}</small>
                      </td>
                      <td>
                        <b>
                          {a.score} / {a.maximum}
                        </b>
                      </td>
                      <td>{a.feedback || '—'}</td>
                      <td>
                        {canEdit && (
                          <Button
                            small
                            onClick={() =>
                              p.open('Edit assessment', <AssessmentForm p={p} assessment={a} />)
                            }
                          >
                            Edit
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      {(tab === 'Lessons'
        ? !p.data.lessons.some((l) => groupId === 'all' || l.groupId === groupId)
        : !p.data.assessments.some((a) => groupId === 'all' || a.groupId === groupId)) && (
        <Empty title={tab === 'Lessons' ? 'No lessons in this view' : 'No assessments recorded'} />
      )}
    </>
  );
}
function LessonForm({ p, lesson: l }: { p: ViewProps; lesson?: Lesson }) {
  return (
    <Form
      onSave={async (fd) => {
        const lesson: Lesson = {
          id: l?.id || uid(),
          groupId: text(fd, 'groupId'),
          title: text(fd, 'title'),
          content: text(fd, 'content'),
          homework: text(fd, 'homework'),
          dueDate: text(fd, 'dueDate') || undefined,
          published: fd.has('published'),
        };
        if (await p.commit({ type: 'lesson.save', lesson }, 'Lesson saved.')) p.close();
      }}
    >
      <div className="form-grid">
        <Field label="Teaching group">
          <select name="groupId" required defaultValue={l?.groupId}>
            {p.data.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {groupName(p, g.id)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Lesson title">
          <input name="title" required defaultValue={l?.title} />
        </Field>
        <Field label="Lesson plan" full>
          <textarea name="content" rows={6} required defaultValue={l?.content} />
        </Field>
        <Field label="Homework" full>
          <textarea name="homework" rows={3} defaultValue={l?.homework} />
        </Field>
        <Field label="Homework due">
          <input name="dueDate" type="date" defaultValue={l?.dueDate} />
        </Field>
      </div>
      <label className="checkbox">
        <input name="published" type="checkbox" defaultChecked={l?.published} />
        Publish to the class and its parents
      </label>
    </Form>
  );
}
function AssessmentForm({ p, assessment: a }: { p: ViewProps; assessment?: Assessment }) {
  const [group, setGroup] = useState(a?.groupId || p.data.groups[0]?.id || '');
  return (
    <Form
      onSave={async (fd) => {
        const assessment: Assessment = {
          id: a?.id || uid(),
          groupId: text(fd, 'groupId'),
          studentId: text(fd, 'studentId'),
          title: text(fd, 'title'),
          score: Number(text(fd, 'score')),
          maximum: Number(text(fd, 'maximum')),
          feedback: text(fd, 'feedback'),
          date: text(fd, 'date'),
        };
        if (assessment.score > assessment.maximum)
          throw new Error('Score cannot exceed the maximum.');
        if (await p.commit({ type: 'assessment.save', assessment }, 'Assessment recorded.'))
          p.close();
      }}
    >
      <div className="form-grid">
        <Field label="Teaching group">
          <select name="groupId" value={group} onChange={(e) => setGroup(e.target.value)}>
            {p.data.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {groupName(p, g.id)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Student">
          <select name="studentId" required defaultValue={a?.studentId || ''}>
            <option value="">Select a student</option>
            {p.data.students
              .filter((s) => s.groupIds.includes(group))
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Assessment title" full>
          <input name="title" required defaultValue={a?.title} />
        </Field>
        <Field label="Score">
          <input name="score" type="number" min="0" step="0.1" required defaultValue={a?.score} />
        </Field>
        <Field label="Out of">
          <input
            name="maximum"
            type="number"
            min="0.1"
            step="0.1"
            required
            defaultValue={a?.maximum || 10}
          />
        </Field>
        <Field label="Assessment date">
          <input name="date" type="date" required defaultValue={a?.date || today()} />
        </Field>
        <Field label="Feedback" full>
          <textarea name="feedback" rows={4} defaultValue={a?.feedback} />
        </Field>
      </div>
    </Form>
  );
}
export function Hr(p: ViewProps) {
  const myStaff = p.data.staff.find((s) => s.userId === p.data.actor.id);
  return (
    <>
      <Heading
        title={p.role === 'admin' ? 'Staff availability & leave' : 'Plan your availability'}
        description="Give the team enough notice to arrange the right cover."
        actions={
          myStaff ? (
            <Button
              variant="primary"
              onClick={() => p.open('Request time away', <LeaveForm p={p} staff={myStaff} />)}
            >
              <Plus size={16} /> Request leave
            </Button>
          ) : undefined
        }
      />
      {p.role === 'admin' && (
        <div className="metrics three">
          <Metric
            label="Awaiting review"
            value={p.data.leaveRequests.filter((l) => l.status === 'pending').length}
            detail="Requests that need a decision"
            icon={Clock3}
          />
          <Metric
            label="Approved"
            value={p.data.leaveRequests.filter((l) => l.status === 'approved').length}
            detail="Availability recorded"
            icon={CheckCheck}
            tone="green"
          />
          <Metric
            label="Active staff"
            value={p.data.staff.filter((s) => s.active).length}
            detail="Teachers and supporting staff"
            icon={Users}
          />
        </div>
      )}
      <Panel
        title="Leave requests"
        description="Approved leave affects the relevant Sunday staffing."
      >
        {p.data.leaveRequests.length ? (
          <div className="panel-body">
            {p.data.leaveRequests.map((l) => (
              <div className="leave-row" key={l.id}>
                <div>
                  <b>{p.data.staff.find((s) => s.id === l.staffId)?.name || 'Staff member'}</b>
                  <p>{l.dates.map((d) => dateText(d, true)).join(' · ')}</p>
                  <small>{l.reason}</small>
                </div>
                <Badge value={l.status} />
                {p.role === 'admin' && l.status === 'pending' && (
                  <div className="inline-actions">
                    <Button
                      small
                      variant="primary"
                      disabled={p.busy}
                      onClick={() =>
                        p.commit(
                          { type: 'leave.review', requestId: l.id, decision: 'approved' },
                          'Leave approved.',
                        )
                      }
                    >
                      Approve
                    </Button>
                    <Button
                      small
                      disabled={p.busy}
                      onClick={() =>
                        p.commit(
                          { type: 'leave.review', requestId: l.id, decision: 'declined' },
                          'Leave declined.',
                        )
                      }
                    >
                      Decline
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <Empty
            title="No leave requests"
            description="Planned absence requests will appear here."
          />
        )}
      </Panel>
      {p.role === 'teacher' && myStaff && (
        <Panel title="Your staff profile">
          <div className="panel-body form-grid">
            <div>
              <span className="eyebrow">Name</span>
              <h3>{myStaff.name}</h3>
            </div>
            <div>
              <span className="eyebrow">Email</span>
              <p>{myStaff.email}</p>
            </div>
            <div>
              <span className="eyebrow">Responsibilities</span>
              <p>{myStaff.approvedRoles.map(display).join(', ')}</p>
            </div>
            <div>
              <span className="eyebrow">Approved groups</span>
              <p>{myStaff.approvedGroups.map((id) => groupName(p, id)).join(' · ')}</p>
            </div>
          </div>
        </Panel>
      )}
    </>
  );
}
function LeaveForm({ p, staff }: { p: ViewProps; staff: Staff }) {
  return (
    <Form
      saveLabel="Submit leave request"
      onSave={async (fd) => {
        const dates = values(fd, 'dates');
        const extra = text(fd, 'extra');
        if (extra && !dates.includes(extra)) dates.push(extra);
        if (!dates.length) throw new Error('Choose at least one Sunday.');
        const request: LeaveRequest = {
          id: uid(),
          staffId: staff.id,
          dates,
          reason: text(fd, 'reason'),
          status: 'pending',
        };
        if (await p.commit({ type: 'leave.save', request }, 'Leave request submitted for review.'))
          p.close();
      }}
    >
      <fieldset>
        <legend>Upcoming Sundays</legend>
        {p.data.sessions
          .filter((s) => s.date >= today())
          .map((s) => (
            <label className="checkbox" key={s.id}>
              <input type="checkbox" name="dates" value={s.date} />
              {dateText(s.date, true)} · {s.title}
            </label>
          ))}
      </fieldset>
      <Field label="Another Sunday">
        <input name="extra" type="date" min={today()} />
      </Field>
      <Field label="Reason / information for management">
        <textarea name="reason" required rows={4} maxLength={2000} />
      </Field>
      <Warning>
        If you cannot attend an imminent session, update your Sunday availability as well so the gap
        is visible immediately.
      </Warning>
    </Form>
  );
}
export function Messages(p: ViewProps) {
  const [selected, setSelected] = useState(p.data.threads[0]?.id || '');
  const [draft, setDraft] = useState('');
  const thread = p.data.threads.find((t) => t.id === selected);
  return (
    <>
      <Heading
        title="Conversations that stay connected"
        description="Private conversations within your Madrassa community."
        actions={
          <Button
            variant="primary"
            onClick={() =>
              p.open(
                'Start a conversation',
                <ThreadForm p={p} onCreated={(id) => setSelected(id)} />,
              )
            }
          >
            <Plus size={16} /> New conversation
          </Button>
        }
      />
      <div className="messenger">
        <div className="thread-list">
          {p.data.threads.map((t) => (
            <button
              key={t.id}
              className={t.id === selected ? 'active' : ''}
              onClick={() => setSelected(t.id)}
            >
              <span className="avatar">
                <MessageCircle size={17} />
              </span>
              <span>
                <b>{t.title}</b>
                <small>{t.messages.at(-1)?.body || 'New conversation'}</small>
              </span>
            </button>
          ))}
          {!p.data.threads.length && <Empty title="No conversations yet" />}
        </div>
        <div className="thread-content">
          {thread ? (
            <>
              <header>
                <h2>{thread.title}</h2>
                <p>
                  {thread.participantIds
                    .map(
                      (id) =>
                        p.data.accounts?.find((a) => a.id === id)?.name ||
                        (id === p.data.actor.id ? 'You' : 'Member'),
                    )
                    .join(', ')}
                </p>
              </header>
              <div className="message-history">
                {thread.messages.map((m) => (
                  <div
                    className={`message ${m.authorId === p.data.actor.id ? 'own' : ''}`}
                    key={m.id}
                  >
                    <span>
                      {m.authorId === p.data.actor.id
                        ? 'You'
                        : p.data.accounts?.find((a) => a.id === m.authorId)?.name || 'Member'}
                    </span>
                    <p>{m.body}</p>
                    <small>
                      {new Date(m.createdAt).toLocaleString('en-GB', {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                        timeZone: 'Europe/London',
                      })}
                    </small>
                  </div>
                ))}
                {!thread.messages.length && (
                  <Empty
                    title="Start the conversation"
                    description="Your first message will appear here."
                  />
                )}
              </div>
              <form
                className="message-compose"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (
                    await p.commit(
                      { type: 'message.send', threadId: thread.id, body: draft },
                      'Message sent.',
                    )
                  )
                    setDraft('');
                }}
              >
                <label className="sr-only" htmlFor="message-body">
                  Your message
                </label>
                <textarea
                  id="message-body"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  rows={2}
                  maxLength={5000}
                  required
                  placeholder="Write a message…"
                />
                <Button type="submit" variant="primary" disabled={p.busy || !draft.trim()}>
                  <Send size={17} />
                  <span>Send</span>
                </Button>
              </form>
            </>
          ) : (
            <Empty
              title="Choose a conversation"
              description="Keep important discussions in one place."
            />
          )}
        </div>
      </div>
    </>
  );
}
function ThreadForm({ p, onCreated }: { p: ViewProps; onCreated: (id: string) => void }) {
  return (
    <Form
      saveLabel="Create conversation"
      onSave={async (fd) => {
        const participants = [...new Set([p.data.actor.id, ...values(fd, 'participants')])];
        if (participants.length < 2) throw new Error('Select at least one other participant.');
        const thread: Thread = {
          id: uid(),
          title: text(fd, 'title'),
          participantIds: participants,
          messages: [],
        };
        if (await p.commit({ type: 'thread.create', thread }, 'Conversation created.')) {
          onCreated(thread.id);
          p.close();
        }
      }}
    >
      <Field label="Conversation title">
        <input name="title" required maxLength={160} placeholder="Sunday teaching resources" />
      </Field>
      <fieldset>
        <legend>Participants</legend>
        {p.data.accounts
          ?.filter((a) => a.id !== p.data.actor.id)
          .map((a) => (
            <label className="checkbox" key={a.id}>
              <input name="participants" type="checkbox" value={a.id} />
              {a.name}
              <small>{a.roles.map(display).join(' · ')}</small>
            </label>
          ))}
        {!p.data.accounts?.some((a) => a.id !== p.data.actor.id) && (
          <p className="muted">No authorised contacts available.</p>
        )}
      </fieldset>
    </Form>
  );
}
export function Settings(p: ViewProps) {
  return (
    <>
      <Heading
        title="Make it work for your Madrassa"
        description="Organisation settings, Sunday defaults and public website content."
      />
      <div className="dashboard-grid">
        <Panel title="Organisation & reminders">
          <div className="panel-body">
            <Form
              onSave={async (fd) => {
                await p.commit(
                  {
                    type: 'settings.save',
                    settings: {
                      name: text(fd, 'name'),
                      timezone: 'Europe/London',
                      contactEmail: text(fd, 'email'),
                      confirmationDaysBefore: Number(text(fd, 'confirmation')),
                      reminderDaysBefore: Number(text(fd, 'reminder')),
                      startTime: text(fd, 'start'),
                      endTime: text(fd, 'end'),
                    },
                  },
                  'Settings saved.',
                );
              }}
            >
              <div className="form-grid">
                <Field label="Organisation name" full>
                  <input name="name" required defaultValue={p.data.settings.name} />
                </Field>
                <Field label="Contact email" full>
                  <input
                    name="email"
                    type="email"
                    required
                    defaultValue={p.data.settings.contactEmail}
                  />
                </Field>
                <Field label="Default start">
                  <input
                    name="start"
                    type="time"
                    required
                    defaultValue={p.data.settings.startTime}
                  />
                </Field>
                <Field label="Default end">
                  <input name="end" type="time" required defaultValue={p.data.settings.endTime} />
                </Field>
                <Field label="Ask for confirmation (days before)">
                  <input
                    name="confirmation"
                    type="number"
                    min="1"
                    max="30"
                    required
                    defaultValue={p.data.settings.confirmationDaysBefore}
                  />
                </Field>
                <Field label="Remind unconfirmed staff (days before)">
                  <input
                    name="reminder"
                    type="number"
                    min="0"
                    max="30"
                    required
                    defaultValue={p.data.settings.reminderDaysBefore}
                  />
                </Field>
              </div>
              <p className="muted small">
                All programmes use Europe/London, including British Summer Time.
              </p>
            </Form>
          </div>
        </Panel>
        <div className="stack">
          <Panel
            title="Public website pages"
            description="Content published here appears on the AMF Connect public site."
            action={
              <Button small onClick={() => p.open('Create website page', <PageForm p={p} />)}>
                <Plus size={15} /> New page
              </Button>
            }
          >
            <div className="panel-body">
              {p.data.pages.map((page) => (
                <div className="list-item" key={page.id}>
                  <div className="stat-row">
                    <b>{page.title}</b>
                    <Badge value={page.published ? 'published' : 'draft'} />
                  </div>
                  <p>
                    {page.body.slice(0, 160)}
                    {page.body.length > 160 ? '…' : ''}
                  </p>
                  <Button
                    small
                    onClick={() => p.open('Edit website page', <PageForm p={p} page={page} />)}
                  >
                    Edit page
                  </Button>
                </div>
              ))}
              {!p.data.pages.length && <Empty title="No website pages yet" />}
            </div>
          </Panel>
          <div className="tip-card">
            <h3>Your public website</h3>
            <p>Review the Madrassa homepage and published content.</p>
            <a className="text-link" href="/" target="_blank" rel="noreferrer">
              Open public site <ExternalLink size={14} />
            </a>
          </div>
        </div>
      </div>
    </>
  );
}
function PageForm({ p, page }: { p: ViewProps; page?: Page }) {
  return (
    <Form
      onSave={async (fd) => {
        const next: Page = {
          id: page?.id || uid(),
          slug: text(fd, 'slug'),
          title: text(fd, 'title'),
          body: text(fd, 'body'),
          published: fd.has('published'),
        };
        if (await p.commit({ type: 'page.save', page: next }, 'Website page saved.')) p.close();
      }}
    >
      <Field label="Page title">
        <input name="title" required defaultValue={page?.title} />
      </Field>
      <Field
        label="Page address"
        hint="Use lowercase letters, numbers and hyphens, for example: admissions"
      >
        <input name="slug" required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" defaultValue={page?.slug} />
      </Field>
      <Field label="Content">
        <textarea name="body" rows={10} required defaultValue={page?.body} />
      </Field>
      <label className="checkbox">
        <input name="published" type="checkbox" defaultChecked={page?.published} />
        Publish on the public site
      </label>
    </Form>
  );
}
function csvFile(name: string, rows: (string | number)[][]) {
  const csv = rows
    .map((row) =>
      row
        .map((value) => {
          let s = String(value);
          if (/^(?:\s*[=+\-@]|[\t\r])/.test(s)) s = "'" + s;
          return '"' + s.replaceAll('"', '""') + '"';
        })
        .join(','),
    )
    .join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function Reports(p: ViewProps) {
  const attendance = p.data.attendance;
  const present = attendance.filter((a) => a.status === 'present' || a.status === 'late').length;
  return (
    <>
      <Heading
        title="Understand the rhythm of your Madrassa"
        description="Clear records to support better decisions."
      />
      <div className="metrics three">
        <Metric
          label="Student attendance"
          value={attendance.length ? `${Math.round((present / attendance.length) * 100)}%` : '—'}
          detail={`${present} present or late of ${attendance.length} marked`}
          icon={Users}
        />
        <Metric
          label="Published Sundays"
          value={p.data.sessions.filter((s) => s.status === 'published').length}
          detail="Programmes shared with the community"
          icon={CalendarDays}
        />
        <Metric
          label="Outstanding fees"
          value={money(p.data.invoices.reduce((n, i) => n + balance(i), 0))}
          detail="Total recorded balance"
          icon={Wallet}
        />
      </div>
      <div className="report-grid">
        <Panel title="Attendance report" description="Registers by student, group and Sunday.">
          <div className="panel-body stack">
            <p>Export recorded attendance for administration and review.</p>
            <Button
              onClick={() =>
                csvFile('amf-attendance.csv', [
                  ['Date', 'Group', 'Student', 'Status', 'Note'],
                  ...attendance.map((a) => [
                    p.data.sessions.find((s) => s.id === a.sessionId)?.date || '',
                    groupName(p, a.groupId),
                    studentName(p, a.studentId),
                    a.status,
                    a.note,
                  ]),
                ])
              }
            >
              <Download size={16} /> Export attendance CSV
            </Button>
          </div>
        </Panel>
        <Panel title="Fee report" description="Invoices, receipts and outstanding balances.">
          <div className="panel-body stack">
            <p>Reconcile the Madrassa fee ledger with your accounts.</p>
            <Button
              onClick={() =>
                csvFile('amf-fees.csv', [
                  ['Student', 'Description', 'Due', 'Amount GBP', 'Received GBP', 'Balance GBP'],
                  ...p.data.invoices.map((i) => [
                    studentName(p, i.studentId),
                    i.description,
                    i.dueDate,
                    (i.amountPence / 100).toFixed(2),
                    ((i.amountPence - balance(i)) / 100).toFixed(2),
                    (balance(i) / 100).toFixed(2),
                  ]),
                ])
              }
            >
              <Download size={16} /> Export fee ledger CSV
            </Button>
          </div>
        </Panel>
      </div>
      <Panel title="Activity history" description="Recent changes recorded by the platform.">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Person</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {[...p.data.audit]
                .reverse()
                .slice(0, 60)
                .map((a) => (
                  <tr key={a.id}>
                    <td>
                      {new Date(a.createdAt).toLocaleString('en-GB', { timeZone: 'Europe/London' })}
                    </td>
                    <td>
                      {p.data.accounts?.find((v) => v.id === a.actorId)?.name ||
                        (a.actorId === p.data.actor.id ? p.data.actor.name : 'Team member')}
                    </td>
                    <td>{display(a.action.replaceAll('.', ' '))}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {!p.data.audit.length && <Empty title="No activity recorded yet" />}
      </Panel>
    </>
  );
}
export function TeacherHome(p: ViewProps) {
  const s = p.session,
    me = p.data.staff.find((st) => st.userId === p.data.actor.id);
  const response =
    me && s ? s.responses[me.id] || { availability: 'pending', arrival: 'not_arrived' } : null;
  const items = me
    ? s?.items.filter(
        (i) =>
          p.data.actor.allClasses ||
          i.visibility === 'staff' ||
          i.slots.some((sl) => sl.staffId === me.id),
      ) || []
    : [];
  return (
    <>
      <Heading
        eyebrow="A calmer Sunday starts here"
        title={`Assalamu Alaikum, ${p.data.actor.name.split(' ')[0]}`}
        description="Your teaching day, your groups and your next steps."
        actions={<SessionSelect {...p} />}
      />
      {me && s && response && s.status === 'published' ? (
        <div className="teacher-confirm">
          <div>
            <span className="eyebrow">{dateText(s.date)}</span>
            <h2>Will you be joining us?</h2>
            <p>A quick confirmation helps everyone plan ahead.</p>
            <div className="inline-actions">
              <Badge value={response.availability} />
              <Badge value={response.arrival} />
            </div>
          </div>
          <div className="stack">
            <div className="inline-actions">
              {(['confirmed', 'tentative', 'unavailable'] as const).map((v) => (
                <Button
                  key={v}
                  variant={response.availability === v ? 'primary' : 'secondary'}
                  disabled={p.busy}
                  onClick={() =>
                    p.commit(
                      {
                        type: 'response.save',
                        sessionId: s.id,
                        staffId: me.id,
                        response: { ...response, availability: v },
                      },
                      'Your availability is recorded.',
                    )
                  }
                >
                  {v === 'confirmed'
                    ? 'I’ll be there'
                    : v === 'tentative'
                      ? 'Not sure yet'
                      : 'I can’t attend'}
                </Button>
              ))}
            </div>
            <div className="inline-actions">
              <Button
                small
                disabled={p.busy}
                onClick={() =>
                  p.commit(
                    {
                      type: 'response.save',
                      sessionId: s.id,
                      staffId: me.id,
                      response: { ...response, arrival: 'checked_in' },
                    },
                    'Your arrival is recorded.',
                  )
                }
              >
                <CheckCircle2 size={15} /> I’ve arrived
              </Button>
              <Button
                small
                onClick={() =>
                  p.open(
                    'Running late',
                    <Form
                      saveLabel="Update arrival"
                      onSave={async (fd) => {
                        if (
                          await p.commit(
                            {
                              type: 'response.save',
                              sessionId: s.id,
                              staffId: me.id,
                              response: {
                                ...response,
                                arrival: 'late',
                                eta: text(fd, 'eta'),
                                note: text(fd, 'note'),
                              },
                            },
                            'Management can see your arrival update.',
                          )
                        )
                          p.close();
                      }}
                    >
                      <Field label="Expected arrival">
                        <input name="eta" type="time" required />
                      </Field>
                      <Field label="Optional note">
                        <textarea name="note" rows={2} />
                      </Field>
                    </Form>,
                  )
                }
              >
                Running late
              </Button>
            </div>
          </div>
        </div>
      ) : s?.status === 'cancelled' ? (
        <Warning>
          This Sunday has been cancelled. Please check announcements for the latest update.
        </Warning>
      ) : s?.status === 'completed' ? (
        <Warning>This Sunday is complete. Attendance confirmation is closed.</Warning>
      ) : s?.status === 'draft' ? (
        <Warning>
          The Sunday programme is being prepared. You can confirm your attendance once it is
          published.
        </Warning>
      ) : (
        <Warning>
          Your staff account or upcoming session is not linked yet. Ask administration to complete
          the staff setup.
        </Warning>
      )}
      <div className="metrics three">
        <Metric
          label="Your activities"
          value={items.length}
          detail="Teaching and supporting duties"
          icon={CalendarDays}
        />
        <Metric
          label="Teaching groups"
          value={p.data.groups.length}
          detail={p.data.actor.allClasses ? 'Organisation-wide access' : 'Your authorised groups'}
          icon={BookOpen}
        />
        <Metric
          label="Students"
          value={p.data.students.length}
          detail="Accessible student records"
          icon={Users}
        />
      </div>
      <div className="dashboard-grid">
        <Panel
          title="Your Sunday programme"
          description={s ? dateText(s.date) : 'Upcoming programme'}
        >
          <Agenda session={s} items={items} />
        </Panel>
        <div className="stack">
          <Panel title="Quick actions">
            <div className="panel-body quick-actions">
              <Button onClick={() => p.navigate('Registers')}>
                <CheckCheck size={17} /> Take a class register <ArrowRight size={15} />
              </Button>
              <Button onClick={() => p.navigate('Curriculum')}>
                <BookOpen size={17} /> Prepare lessons <ArrowRight size={15} />
              </Button>
              <Button onClick={() => p.navigate('Availability & leave')}>
                <CalendarDays size={17} /> Plan time away <ArrowRight size={15} />
              </Button>
            </div>
          </Panel>
          <Panel title="Staff updates">
            <div className="panel-body">
              {p.data.announcements
                .filter((a) => a.status === 'published')
                .slice(0, 3)
                .map((a) => (
                  <div className="list-item" key={a.id}>
                    <h3>{a.title}</h3>
                    <p>
                      {a.body.slice(0, 150)}
                      {a.body.length > 150 ? '…' : ''}
                    </p>
                  </div>
                ))}
              <Button small onClick={() => p.navigate('Announcements')}>
                All announcements <ArrowRight size={14} />
              </Button>
            </div>
          </Panel>
        </div>
      </div>
      <SessionLessonPlans {...p} />
    </>
  );
}
export function ParentHome(p: ViewProps) {
  const children = p.data.students.filter((s) => p.data.actor.childIds.includes(s.id));
  const pending = p.data.announcements.filter(
    (a) =>
      a.status === 'published' &&
      a.requiresAcknowledgement &&
      !a.acknowledgedBy.includes(p.data.actor.id),
  );
  return (
    <>
      <Heading
        eyebrow="Your Madrassa community"
        title={`Assalamu Alaikum, ${p.data.actor.name.split(' ')[0]}`}
        description="The little things that keep your family connected."
        actions={<SessionSelect {...p} />}
      />
      {pending.length > 0 && (
        <div className="readiness-banner attention">
          <div>
            <span className="eyebrow">A quick read</span>
            <h2>
              {pending.length} important {pending.length === 1 ? 'update needs' : 'updates need'}{' '}
              your acknowledgement
            </h2>
            <p>{pending[0].title}</p>
          </div>
          <Button onClick={() => p.navigate('Announcements')}>
            Read updates <ArrowRight size={16} />
          </Button>
        </div>
      )}
      <div className="child-cards">
        {children.map((c) => (
          <div className="child-card" key={c.id}>
            <span className="avatar large">{initials(c.name)}</span>
            <div>
              <span className="eyebrow">Your child</span>
              <h2>{c.name}</h2>
              <p>{c.groupIds.map((id) => groupName(p, id)).join(' · ')}</p>
            </div>
            <div className="inline-actions">
              <Button
                small
                onClick={() =>
                  p.open('Report a child’s absence', <AbsenceForm p={p} student={c} />)
                }
              >
                Report absence
              </Button>
              <Button small onClick={() => p.navigate('Learning')}>
                View learning <ArrowRight size={15} />
              </Button>
            </div>
          </div>
        ))}
      </div>
      <div className="dashboard-grid">
        <Panel
          title="Coming up this Sunday"
          description={p.session ? dateText(p.session.date) : 'Your next programme'}
        >
          <Agenda session={p.session} />
        </Panel>
        <div className="stack">
          <Panel title="Your family’s fees" action={<Wallet size={20} />}>
            <div className="panel-body">
              <span className="eyebrow">Outstanding balance</span>
              <div className="large-value">
                {money(p.data.invoices.reduce((n, i) => n + balance(i), 0))}
              </div>
              <Button onClick={() => p.navigate('Fees & payments')}>
                View payments <ArrowRight size={15} />
              </Button>
            </div>
          </Panel>
          <Panel title="Learning at home">
            <div className="panel-body">
              {p.data.lessons
                .filter((l) => l.published && l.homework)
                .slice(0, 3)
                .map((l) => (
                  <div className="list-item" key={l.id}>
                    <h3>{l.title}</h3>
                    <p>{l.homework}</p>
                    {l.dueDate && <small>Due {dateText(l.dueDate, true)}</small>}
                  </div>
                ))}
              {!p.data.lessons.some((l) => l.published && l.homework) && (
                <p className="muted">No homework has been shared yet.</p>
              )}
              <Button small onClick={() => p.navigate('Learning')}>
                Open learning <ArrowRight size={14} />
              </Button>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}

export function AbsenceForm({ p, student }: { p: ViewProps; student: Student }) {
  return (
    <Form
      saveLabel="Report absence"
      onSave={async (fd) => {
        if (
          await p.commit(
            {
              type: 'absence.report',
              studentId: student.id,
              sessionId: text(fd, 'sessionId'),
              note: text(fd, 'note'),
            },
            'Absence reported. The Madrassa can see your update.',
          )
        )
          p.close();
      }}
    >
      <p>
        Report an upcoming absence for <strong>{student.name}</strong>.
      </p>
      <Field label="Sunday session">
        <select name="sessionId" required defaultValue={p.session?.id || ''}>
          <option value="">Choose a Sunday</option>
          {p.data.sessions
            .filter((s) => s.status === 'published' && s.date >= today())
            .map((s) => (
              <option key={s.id} value={s.id}>
                {dateText(s.date)} · {s.title}
              </option>
            ))}
        </select>
      </Field>
      <Field label="Optional note for the Madrassa">
        <textarea
          name="note"
          rows={4}
          maxLength={1000}
          placeholder="Let the teaching team know anything useful."
        />
      </Field>
      <Warning>
        This records a parent-reported absence against the child's teaching groups for the selected
        Sunday.
      </Warning>
    </Form>
  );
}
