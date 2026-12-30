import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type {
  MailDraft,
  MailDraftInput,
  MailFolder,
  MailMessage,
  MailSendAttempt,
  MailStatus,
} from '../../packages/contracts/src/mail';

// Only synthetic email is used. These routes never authenticate to a mail provider
// or submit an email, even when the UI's Send control is exercised.
async function mailbox(
  page: Page,
  options: {
    connected?: boolean;
    sending?: boolean;
    uncertainSend?: boolean;
    connectError?: boolean;
    rejectFirst?: boolean;
    canonicalDraftText?: string;
  } = {},
) {
  const state = {
    sends: [] as { owner: string; operationId: string; draftId: string; expectedVersion: number }[],
    requests: [] as { owner: string; path: string; method: string }[],
    connectError: !!options.connectError,
    completeUncertain: false,
    owner: new Map<
      string,
      {
        connected: boolean;
        drafts: MailDraft[];
        attempts: Map<string, MailSendAttempt>;
        displayName: string;
        signature: string;
      }
    >(),
  };
  const folders: MailFolder[] = [
    { path: 'INBOX', name: 'Inbox', role: 'inbox', unread: 2, total: 3 },
    { path: 'Sent', name: 'Sent', role: 'sent', unread: 0, total: 0 },
    { path: 'Drafts', name: 'Drafts', role: 'drafts', unread: 0, total: 0 },
    { path: 'Archive', name: 'Archive', role: 'archive', unread: 0, total: 0 },
    { path: 'Trash', name: 'Trash', role: 'trash', unread: 0, total: 0 },
  ];
  const messages: MailMessage[] = [
    {
      reference: { folder: 'INBOX', uidValidity: '12345', uid: 42 },
      messageId: '<sunday-plan@example.test>',
      references: [],
      threadKey: '<sunday-plan@example.test>',
      from: [{ address: 'office@almahdifoundation.co.uk', name: 'Madrassa office' }],
      replyTo: [{ address: 'planning@almahdifoundation.co.uk', name: 'Sunday planning' }],
      to: [{ address: 'admin@almahdifoundation.co.uk' }],
      cc: [{ address: 'colleague@example.test' }],
      subject: 'Getting ready for Sunday',
      date: '2026-12-28T15:20:00.000Z',
      seen: false,
      flagged: false,
      hasAttachments: true,
      size: 1048,
      text: 'Assalamu Alaikum,\n\nPlease review the lesson resources before Sunday.\n\nThank you,\nThe Madrassa team',
      html: '<h2>Sunday preparation</h2><p style="font-weight:bold;background-image:url(https://tracking.invalid/background)">Please review the lesson resources.</p><a href="https://example.test/lessons" onclick="parent.__mailScriptRan = true">Lesson resources</a><a href="javascript:parent.__mailScriptRan = true">Unsafe link</a><img src="https://tracking.invalid/pixel"><script>parent.__mailScriptRan = true</script>',
      remoteContentBlocked: true,
      attachments: [{ id: '0', name: 'sunday-checklist.txt', contentType: 'text/plain', size: 25 }],
    },
    {
      reference: { folder: 'INBOX', uidValidity: '12345', uid: 41 },
      messageId: '<sunday-reply@example.test>',
      inReplyTo: '<sunday-plan@example.test>',
      references: ['<sunday-plan@example.test>'],
      threadKey: '<sunday-plan@example.test>',
      from: [{ address: 'colleague@example.test', name: 'Amina Hussain' }],
      to: [{ address: 'admin@almahdifoundation.co.uk' }],
      cc: [],
      subject: 'Re: Getting ready for Sunday',
      date: '2026-12-28T14:10:00.000Z',
      seen: true,
      flagged: true,
      hasAttachments: false,
      size: 500,
      text: 'My class resources are ready. Thank you.',
      remoteContentBlocked: false,
      attachments: [],
    },
    {
      reference: { folder: 'INBOX', uidValidity: '12345', uid: 40 },
      messageId: '<family-update@example.test>',
      references: [],
      threadKey: '<family-update@example.test>',
      from: [{ address: 'parent@example.test', name: 'Sara Ahmed' }],
      to: [{ address: 'admin@almahdifoundation.co.uk' }],
      cc: [],
      subject: 'A quick family update',
      date: '',
      seen: false,
      flagged: false,
      hasAttachments: false,
      size: 450,
      text: 'Thank you for the update about this week.',
      remoteContentBlocked: false,
      attachments: [],
    },
  ];
  await page.route('**/v1/mail/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    const path = url.pathname.replace('/v1/mail/', '');
    const owner = (req.headers().authorization || '').replace('Bearer demo:', '');
    state.requests.push({ owner, path, method: req.method() });
    const data = req.method() === 'POST' ? req.postDataJSON() : undefined;
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (owner === 'parent') return json({ error: 'Staff email access is required.' }, 403);
    if (!state.owner.has(owner))
      state.owner.set(owner, {
        connected: options.connected ?? true,
        drafts: [],
        attempts: new Map(),
        displayName: owner === 'teacher' ? 'Teacher One' : 'AMF Administrator',
        signature: 'With salaams,\nAl Mahdi Foundation',
      });
    const account = state.owner.get(owner)!;
    if (path === 'status')
      return json({
        configured: true,
        connected: account.connected,
        sendingEnabled: options.sending ?? true,
        address: `${owner}@almahdifoundation.co.uk`,
        displayName: account.displayName,
        signature: account.signature,
        maxAttachmentBytes: 1024 * 1024,
        maxTotalAttachmentBytes: 2 * 1024 * 1024,
        maxAttachments: 4,
      } satisfies MailStatus);
    if (path === 'connect') {
      if (state.connectError)
        return json(
          {
            error:
              'The email server certificate could not be verified. Ask administration to repair the secure mail connection.',
          },
          502,
        );
      account.connected = true;
      return json({ connected: true });
    }
    if (path === 'disconnect') {
      account.connected = false;
      return json({ disconnected: true });
    }
    if (path === 'profile') {
      account.displayName = data.displayName;
      account.signature = data.signature;
      return json({ saved: true });
    }
    if (path === 'folders') return json({ folders });
    if (path === 'folders/create') {
      folders.push({ path: data.name, name: data.name, role: 'other', unread: 0, total: 0 });
      return json({ created: true });
    }
    if (path === 'messages') {
      if (url.searchParams.get('q') === 'older' && !url.searchParams.get('cursor'))
        return json({
          messages: [],
          uidValidity: '12345',
          nextCursor: 'older-cursor',
          hasMore: true,
        });
      let result = messages.filter((m) => m.reference.folder === url.searchParams.get('folder'));
      if (url.searchParams.get('q') && url.searchParams.get('q') !== 'older')
        result = result.filter((m) =>
          (m.subject + m.text).toLowerCase().includes(url.searchParams.get('q')!.toLowerCase()),
        );
      if (url.searchParams.get('unread') === 'true') result = result.filter((m) => !m.seen);
      if (url.searchParams.get('flagged') === 'true') result = result.filter((m) => m.flagged);
      return json({ messages: result, uidValidity: '12345', hasMore: false });
    }
    if (path === 'message') {
      const message = messages.find(
        (m) =>
          m.reference.uid === Number(url.searchParams.get('uid')) &&
          m.reference.folder === url.searchParams.get('folder'),
      );
      return message ? json({ message }) : json({ error: 'Message not found.' }, 404);
    }
    if (path === 'attachment')
      return route.fulfill({
        status: 200,
        contentType: 'application/octet-stream',
        body: 'Synthetic Sunday checklist',
      });
    if (path === 'flags') {
      const m = messages.find((m) => m.reference.uid === data.reference.uid);
      if (m) {
        if (data.seen !== undefined) m.seen = data.seen;
        if (data.flagged !== undefined) m.flagged = data.flagged;
      }
      return json({ saved: true });
    }
    if (path === 'move') {
      const m = messages.find((m) => m.reference.uid === data.reference.uid);
      if (m) m.reference.folder = data.destination;
      return json({ moved: true });
    }
    if (path === 'drafts') return json({ drafts: account.drafts });
    if (path === 'drafts/save') {
      const previous = account.drafts.find((d) => d.id === data.id);
      if (previous && previous.version !== data.expectedVersion)
        return json({ error: 'This draft changed. Reopen the latest version.' }, 409);
      const draft: MailDraft = {
        id: previous?.id || `draft-${owner}-${account.drafts.length + 1}`,
        version: (previous?.version || 0) + 1,
        subject: data.message.subject,
        to: data.message.to,
        updatedAt: '2026-12-29T10:15:00.000Z',
        message: {
          ...data.message,
          ...(options.canonicalDraftText === undefined ? {} : { text: options.canonicalDraftText }),
        } as MailDraftInput,
      };
      account.drafts = [...account.drafts.filter((d) => d.id !== draft.id), draft];
      return json({ draft });
    }
    if (path.startsWith('drafts/') && path.endsWith('/delete')) {
      account.drafts = account.drafts.filter((d) => d.id !== path.split('/')[1]);
      return json({ deleted: true });
    }
    if (path.startsWith('drafts/')) {
      const draft = account.drafts.find((d) => d.id === path.split('/')[1]);
      return draft ? json({ draft }) : json({ error: 'Draft not found.' }, 404);
    }
    if (path === 'send') {
      state.sends.push({ owner, ...data });
      const draft = account.drafts.find((d) => d.id === data.draftId)!;
      const rejected = options.rejectFirst && state.sends.length === 1;
      const attempt: MailSendAttempt = {
        operationId: data.operationId,
        draftId: draft.id,
        status: options.uncertainSend ? 'unknown' : rejected ? 'rejected' : 'accepted',
        messageId: '<submitted@example.test>',
        accepted:
          options.uncertainSend || rejected
            ? []
            : [...draft.message.to, ...draft.message.cc, ...draft.message.bcc],
        rejected: rejected ? draft.message.to : [],
        sentCopy: options.uncertainSend ? 'unknown' : 'failed',
        explanation: options.uncertainSend
          ? 'The connection ended before the server response could be confirmed. Do not resend automatically.'
          : rejected
            ? 'The server rejected all recipients before acceptance.'
            : 'Your outgoing mail server accepted this message.',
        createdAt: '2026-12-29T10:16:00.000Z',
      };
      account.attempts.set(data.operationId, attempt);
      draft.operationId = data.operationId;
      draft.sendState = attempt.status;
      if (options.uncertainSend) return route.abort('timedout');
      return json({ attempt });
    }
    if (path.startsWith('send/')) {
      const attempt = account.attempts.get(path.split('/')[1]);
      if (!attempt) return json({ error: 'This send attempt has not been recorded.' }, 404);
      if (state.completeUncertain) {
        attempt.status = 'accepted';
        attempt.sentCopy = 'saved';
        attempt.accepted = ['recipient@example.test'];
        attempt.explanation = 'Your mail server accepted the message.';
      }
      return json({ attempt });
    }
    return json({ error: 'Unknown synthetic endpoint: ' + path }, 404);
  });
  return state;
}
async function nav(page: Page, label: string) {
  const navigation = page.getByRole('navigation', { name: 'Workspace navigation' });
  await expect(navigation).toBeAttached();
  const opener = page.getByRole('button', { name: 'Open navigation', exact: true });
  if (await opener.isVisible()) await opener.click();
  await navigation.getByRole('button', { name: label, exact: true }).click();
}
async function enter(page: Page, identity = 'admin') {
  await page.goto('/app');
  await expect(page.getByLabel('Demo identity')).toBeVisible();
  if (identity !== 'admin') await page.getByLabel('Demo identity').selectOption(identity);
  await nav(page, 'Email');
  await expect(page.getByRole('heading', { name: 'Your staff email', exact: true })).toBeVisible();
}
const compose = (page: Page) => page.getByRole('dialog', { name: /Compose email|Continue draft/ });
async function openFirst(page: Page) {
  await page
    .getByRole('button', {
      name: 'Unread: Getting ready for Sunday from Madrassa office',
      exact: true,
    })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Getting ready for Sunday', exact: true }),
  ).toBeVisible();
}
async function folder(page: Page, value: string) {
  await expect(page.locator('.mail-workspace')).toBeVisible();
  const picker = page.getByLabel('Email folder', { exact: true });
  if (await picker.isVisible()) await picker.selectOption(value);
  else
    await page
      .getByRole('complementary', { name: 'Email folders' })
      .getByRole('button', { name: value === '__amf_drafts__' ? 'Drafts' : value, exact: true })
      .click();
}

test('staff mailbox connection handles TLS errors and private account settings', async ({
  page,
}) => {
  const state = await mailbox(page, { connected: false, connectError: true });
  await enter(page);
  await page.getByRole('button', { name: 'Connect mailbox', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect mailbox' });
  await dialog.getByLabel('Mailbox address').fill('admin@almahdifoundation.co.uk');
  await dialog.getByLabel('Mailbox password').fill('synthetic-test-password');
  await dialog.getByRole('button', { name: 'Connect mailbox', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('certificate could not be verified');
  await expect(dialog.getByLabel('Mailbox password')).toHaveValue('synthetic-test-password');
  state.connectError = false;
  await dialog.getByRole('button', { name: 'Connect mailbox', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Compose', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Mailbox settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Mailbox settings' });
  await settings.getByLabel('Sender name').fill('AMF Sunday Team');
  await settings.getByLabel('Email signature').fill('With salaams,\nAMF Sunday Team');
  await settings.getByRole('button', { name: 'Save mailbox settings', exact: true }).click();
  await expect(settings).toHaveCount(0);
  expect(state.owner.get('admin')?.displayName).toBe('AMF Sunday Team');
  await page.getByRole('button', { name: 'Mailbox settings', exact: true }).click();
  await settings.getByRole('button', { name: 'Disconnect mailbox', exact: true }).click();
  await settings.getByRole('button', { name: 'Keep connected', exact: true }).click();
  expect(state.owner.get('admin')?.connected).toBe(true);
  await settings.getByRole('button', { name: 'Disconnect mailbox', exact: true }).click();
  await settings.getByRole('button', { name: 'Confirm disconnect', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Connect mailbox', exact: true })).toBeVisible();
  expect(state.sends).toHaveLength(0);
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(storage).not.toContain('synthetic-test-password');
});

test('email reading, related messages, safe formatted view, search and folder actions work', async ({
  page,
}, info) => {
  const errors: string[] = [],
    external: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (r.url().includes('tracking.invalid')) external.push(r.url());
  });
  const state = await mailbox(page);
  await enter(page);
  await openFirst(page);
  await expect(
    page.getByRole('heading', { name: 'Related messages in this folder' }),
  ).toBeVisible();
  await expect(page.getByText('External images and tracking content are blocked.')).toBeVisible();
  await page.getByRole('button', { name: 'Show formatted email', exact: true }).click();
  const frame = page.locator('iframe[title="Formatted email content"]');
  await expect(frame).toHaveAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
  await expect(
    frame.contentFrame().getByRole('heading', { name: 'Sunday preparation' }),
  ).toBeVisible();
  await expect(frame.contentFrame().locator('img, script, iframe, [onclick]')).toHaveCount(0);
  const lessonLink = frame.contentFrame().getByRole('link', { name: 'Lesson resources' });
  await expect(lessonLink).toHaveAttribute('href', 'https://example.test/lessons');
  await expect(lessonLink).toHaveAttribute('target', '_blank');
  await expect(lessonLink).toHaveAttribute('rel', 'noopener noreferrer nofollow');
  await expect(frame.contentFrame().getByText('Unsafe link', { exact: true })).not.toHaveAttribute(
    'href',
  );
  await expect(frame.contentFrame().getByText('Please review the lesson resources.')).toHaveCSS(
    'font-weight',
    '700',
  );
  expect(
    await page.evaluate(() => (window as unknown as { __mailScriptRan?: boolean }).__mailScriptRan),
  ).toBeUndefined();
  expect(external).toEqual([]);
  await page.getByRole('button', { name: 'Show plain text', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download sunday-checklist.txt', exact: true }).click();
  expect(await readFile((await (await downloading).path())!, 'utf8')).toBe(
    'Synthetic Sunday checklist',
  );
  await page.screenshot({ path: info.outputPath('webmail-desktop.png') });
  await page.getByRole('button', { name: 'Star message', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unstar message', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reply all', exact: true }).click();
  await expect(compose(page).getByLabel('To', { exact: true })).toHaveValue(
    'planning@almahdifoundation.co.uk',
  );
  await expect(compose(page).getByLabel('Cc', { exact: true })).toHaveValue(
    'colleague@example.test',
  );
  await compose(page).getByRole('button', { name: 'Close composer', exact: true }).click();
  await compose(page).getByRole('button', { name: 'Discard changes', exact: true }).click();
  await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await compose(page)
    .getByRole('button', { name: 'Add original attachments', exact: true })
    .click();
  await expect(
    compose(page).getByRole('button', { name: 'Remove sunday-checklist.txt' }),
  ).toBeVisible();
  await compose(page).getByRole('button', { name: 'Close composer', exact: true }).click();
  await compose(page).getByRole('button', { name: 'Discard changes', exact: true }).click();
  await page.getByLabel('Search email').fill('older');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No matches in this section' })).toBeVisible();
  await page.getByRole('button', { name: 'Load earlier messages', exact: true }).click();
  await expect(
    page.getByRole('button', {
      name: 'Getting ready for Sunday from Madrassa office',
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Clear email search', exact: true }).click();
  await page
    .getByRole('button', { name: 'Getting ready for Sunday from Madrassa office', exact: true })
    .click();
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Message moved.' })).toBeVisible();
  await folder(page, 'Archive');
  await expect(
    page.getByRole('button', {
      name: 'Getting ready for Sunday from Madrassa office',
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Create email folder', exact: true }).click();
  const createFolder = page.getByRole('dialog', { name: 'Create email folder' });
  await createFolder.getByLabel('Folder name').fill('Lesson preparation');
  await createFolder.getByRole('button', { name: 'Create folder', exact: true }).click();
  await expect(
    page.getByLabel('Email folder').getByRole('option', { name: 'Lesson preparation' }),
  ).toHaveCount(1);
  expect(errors).toEqual([]);
  expect(state.sends).toHaveLength(0);
});

test('saved drafts survive reload and sending distinguishes server acceptance from a Sent-copy error', async ({
  page,
}, info) => {
  const state = await mailbox(page);
  await enter(page);
  await page.getByRole('button', { name: 'Compose', exact: true }).click();
  const editor = compose(page);
  await expect(editor.getByLabel('Message', { exact: true })).toContainText('With salaams,');
  await editor.getByLabel('To', { exact: true }).fill('recipient@example.test');
  await editor.getByLabel('Subject', { exact: true }).fill('Staff lesson preparation');
  await editor
    .getByLabel('Message', { exact: true })
    .fill('Please review the attached synthetic checklist.');
  await editor.getByLabel('Add attachments', { exact: true }).setInputFiles({
    name: 'lesson-note.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Synthetic note only'),
  });
  await editor.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(editor.getByRole('status')).toContainText('Draft saved.');
  await editor.getByRole('button', { name: 'Close composer', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  await nav(page, 'Email');
  await folder(page, '__amf_drafts__');
  await page.getByRole('button', { name: /Staff lesson preparation/ }).click();
  await expect(editor.getByLabel('Subject', { exact: true })).toHaveValue(
    'Staff lesson preparation',
  );
  await expect(editor.getByRole('button', { name: 'Remove lesson-note.txt' })).toBeVisible();
  await editor.getByLabel('Message', { exact: true }).fill('Updated synthetic note.');
  await editor.getByRole('button', { name: 'Close composer', exact: true }).click();
  await expect(editor.getByRole('group', { name: 'Unsaved email changes' })).toBeVisible();
  await editor.getByRole('button', { name: 'Keep writing', exact: true }).click();
  await expect(editor).toBeVisible();
  await page.screenshot({ path: info.outputPath('webmail-compose.png') });
  await editor.getByRole('button', { name: 'Send email', exact: true }).click();
  await expect(editor.getByRole('heading', { name: 'Accepted by your mail server' })).toBeVisible();
  await expect(editor.getByText(/Sent-folder copy could not be saved/)).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Send email', exact: true })).toBeDisabled();
  expect(state.sends).toHaveLength(1);
  expect(state.owner.get('admin')?.drafts[0].message.text).toBe('Updated synthetic note.');
  expect(state.owner.get('admin')?.drafts[0].message.attachments[0].dataBase64).toBe(
    Buffer.from('Synthetic note only').toString('base64'),
  );
});

test('an uncertain send is checked with the same operation and never submitted again automatically', async ({
  page,
}) => {
  const state = await mailbox(page, { uncertainSend: true });
  await enter(page);
  await page.getByRole('button', { name: 'Compose', exact: true }).click();
  const editor = compose(page);
  await editor.getByLabel('To', { exact: true }).fill('recipient@example.test');
  await editor.getByLabel('Subject', { exact: true }).fill('One submission only');
  await editor.getByLabel('Message', { exact: true }).fill('A synthetic uncertainty check.');
  await editor.getByRole('button', { name: 'Send email', exact: true }).click();
  await expect(editor.getByRole('heading', { name: 'Send outcome needs checking' })).toBeVisible();
  expect(state.sends).toHaveLength(1);
  await editor.getByRole('button', { name: 'Check send status', exact: true }).click();
  await expect(editor.getByRole('button', { name: 'Send email', exact: true })).toBeDisabled();
  expect(state.sends).toHaveLength(1);
  state.completeUncertain = true;
  await editor.getByRole('button', { name: 'Check send status', exact: true }).click();
  await expect(editor.getByRole('heading', { name: 'Accepted by your mail server' })).toBeVisible();
  await expect(editor.getByText('A copy was saved in Sent.')).toBeVisible();
  expect(state.sends).toHaveLength(1);
  expect(
    state.requests.filter((r) => r.path === 'send/' + state.sends[0].operationId).length,
  ).toBeGreaterThanOrEqual(3);
});

test('a definitely rejected draft can be deliberately edited and submitted with a new operation', async ({
  page,
}) => {
  const state = await mailbox(page, { rejectFirst: true });
  await enter(page);
  await page.getByRole('button', { name: 'Compose', exact: true }).click();
  const editor = compose(page);
  await editor.getByLabel('To', { exact: true }).fill('wrong@example.test');
  await editor.getByLabel('Subject', { exact: true }).fill('Correct a rejected address');
  await editor.getByRole('button', { name: 'Send email', exact: true }).click();
  await expect(
    editor.getByRole('heading', { name: 'The server did not accept this message' }),
  ).toBeVisible();
  await expect(editor.getByLabel('To', { exact: true })).toBeDisabled();
  await editor.getByRole('button', { name: 'Edit rejected draft', exact: true }).click();
  await editor.getByLabel('To', { exact: true }).fill('correct@example.test');
  await editor.getByRole('button', { name: 'Send email', exact: true }).click();
  await expect(editor.getByRole('heading', { name: 'Accepted by your mail server' })).toBeVisible();
  expect(state.sends).toHaveLength(2);
  expect(state.sends[0].operationId).not.toBe(state.sends[1].operationId);
  expect(state.owner.get('admin')?.drafts[0].message.to).toEqual(['correct@example.test']);
  await editor.getByRole('button', { name: 'Delete draft', exact: true }).click();
  await editor
    .getByRole('group', { name: 'Delete saved draft' })
    .getByRole('button', { name: 'Delete draft', exact: true })
    .click();
  await expect(editor).toHaveCount(0);
  expect(state.owner.get('admin')?.drafts).toHaveLength(0);
  expect(state.sends).toHaveLength(2);
});

test('email access and saved drafts stay with the signed-in staff account', async ({ page }) => {
  const state = await mailbox(page, { sending: false });
  await enter(page);
  await page.getByRole('button', { name: 'Compose', exact: true }).click();
  const editor = compose(page);
  await editor.getByLabel('Subject', { exact: true }).fill('Administrator private draft');
  await editor.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(editor.getByRole('status')).toContainText('Draft saved.');
  await expect(editor.getByRole('button', { name: 'Send email', exact: true })).toBeDisabled();
  await editor.getByRole('button', { name: 'Close composer', exact: true }).click();
  await page.getByLabel('Workspace', { exact: true }).selectOption('teacher');
  await nav(page, 'Email');
  await folder(page, '__amf_drafts__');
  await expect(page.getByRole('button', { name: /Administrator private draft/ })).toBeVisible();
  await page.getByLabel('Demo identity').selectOption('teacher');
  await nav(page, 'Email');
  await folder(page, '__amf_drafts__');
  await expect(page.getByRole('heading', { name: 'No saved drafts' })).toBeVisible();
  await expect(page.getByText('Administrator private draft')).toHaveCount(0);
  await page.getByLabel('Demo identity').selectOption('parent');
  await expect(
    page
      .getByRole('navigation', { name: 'Workspace navigation' })
      .getByRole('button', { name: 'Email', exact: true }),
  ).toHaveCount(0);
  expect(state.requests.filter((r) => r.owner === 'parent')).toEqual([]);
  expect(state.sends).toHaveLength(0);
});

test('phone email reading and composer remain usable with keyboard and 200 percent text', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await mailbox(page);
  await enter(page, 'teacher');
  await openFirst(page);
  await expect(page.getByRole('button', { name: 'Back to messages', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('webmail-phone.png') });
  await page.getByRole('button', { name: 'Back to messages', exact: true }).click();
  await expect(
    page.getByRole('button', {
      name: 'Getting ready for Sunday from Madrassa office',
      exact: true,
    }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Getting ready for Sunday', exact: true }),
  ).toBeFocused();
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  await page.screenshot({ path: info.outputPath('webmail-expanded-text.png') });
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  const editor = compose(page);
  await expect(editor.getByLabel('To', { exact: true })).toHaveValue(
    'planning@almahdifoundation.co.uk',
  );
  await page.setViewportSize({ width: 320, height: 780 });
  expect(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath('webmail-composer-mobile.png') });
  await page.keyboard.press('Escape');
  await expect(editor.getByRole('group', { name: 'Unsaved email changes' })).toBeVisible();
  await editor.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('formatted email retains selected text and links across canonical draft saves, reload and send locking', async ({
  page,
}, info) => {
  const state = await mailbox(page, {
    canonicalDraftText: 'Sunday lesson notes [https://example.test/lesson]',
  });
  await enter(page);
  await page.getByRole('button', { name: 'Compose', exact: true }).click();
  const dialog = compose(page);
  const body = dialog.getByRole('textbox', { name: 'Message', exact: true });
  await dialog.getByLabel('To', { exact: true }).fill('recipient@example.test');
  await dialog.getByLabel('Subject', { exact: true }).fill('Formatted Sunday notes');
  await body.fill('Sunday lesson notes');
  await body.press('ControlOrMeta+a');
  await dialog.getByRole('button', { name: 'Bold', exact: true }).click();
  await dialog.getByRole('button', { name: 'Italic', exact: true }).click();
  await dialog.getByRole('button', { name: 'Underline', exact: true }).click();
  await expect(body.locator('strong')).toHaveText('Sunday lesson notes');
  await expect(body.locator('em')).toHaveText('Sunday lesson notes');
  await expect(body.locator('u')).toHaveText('Sunday lesson notes');
  await expect(body.locator('em')).toHaveCSS('font-style', 'italic');
  // Computed font-style alone passed when only upright fonts were available.
  // Assert real local italic faces load while global font synthesis is off.
  const italicFaces = await page.evaluate(async () =>
    Promise.all(
      ['400', '700'].map(async (weight) => {
        const faces = await document.fonts.load(
          `italic ${weight} 16px "DM Sans"`,
          'Sunday lesson notes',
        );
        return faces.some(
          (face) =>
            face.family.replace(/["']/g, '') === 'DM Sans' &&
            face.style === 'italic' &&
            face.weight === weight &&
            face.status === 'loaded',
        );
      }),
    ),
  );
  expect(italicFaces).toEqual([true, true]);
  await dialog.getByRole('button', { name: 'Insert link', exact: true }).click();
  await expect(dialog.getByLabel('Link address', { exact: true })).toBeFocused();
  await dialog.getByLabel('Link address', { exact: true }).fill('javascript:alert(1)');
  await dialog.getByRole('button', { name: 'Apply link', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Enter a valid');
  await dialog.getByLabel('Link address', { exact: true }).fill('https://example.test/lesson');
  await dialog.getByLabel('Link address', { exact: true }).press('Enter');
  await expect(body.locator('a')).toHaveText('Sunday lesson notes');
  await expect(body.locator('a')).toHaveAttribute('href', 'https://example.test/lesson');
  await expect(body).toBeFocused();
  await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Draft saved.');
  expect(state.owner.get('admin')?.drafts[0].message.html).toContain('<strong>');
  expect(state.owner.get('admin')?.drafts[0].message.text).toBe(
    'Sunday lesson notes [https://example.test/lesson]',
  );
  await dialog.getByRole('button', { name: 'Close composer', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await nav(page, 'Email');
  await folder(page, '__amf_drafts__');
  await page.getByRole('button', { name: /Formatted Sunday notes/ }).click();
  await expect(body.locator('strong')).toHaveText('Sunday lesson notes');
  await expect(body.locator('a')).toHaveAttribute('href', 'https://example.test/lesson');
  await body.press('ControlOrMeta+End');
  await body.pressSequentially('!');
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(body).toHaveText('Sunday lesson notes');
  await page.screenshot({ path: info.outputPath('webmail-rich-editor-desktop.png') });
  await page.setViewportSize({ width: 320, height: 780 });
  const toolbar = dialog.getByRole('toolbar', { name: 'Message formatting' });
  await toolbar.scrollIntoViewIfNeeded();
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(
    true,
  );
  for (const button of await toolbar.getByRole('button').all()) {
    const bounds = await button.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(48);
    expect(bounds?.height).toBeGreaterThanOrEqual(48);
  }
  await page.screenshot({ path: info.outputPath('webmail-rich-editor-320.png') });
  const enlarged = await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await toolbar.scrollIntoViewIfNeeded();
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(
    true,
  );
  await page.screenshot({ path: info.outputPath('webmail-rich-editor-200-percent.png') });
  await enlarged.evaluate((element) => element.parentNode?.removeChild(element));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await dialog.getByRole('button', { name: 'Close composer', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: /Formatted Sunday notes/ }).click();
  await dialog.getByRole('button', { name: 'Send email', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Accepted by your mail server' })).toBeVisible();
  await expect(body).toHaveAttribute('contenteditable', 'false');
  await expect(dialog.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await dialog.getByRole('button', { name: 'Bold', exact: true }).click({ force: true });
  await expect(body.locator('strong')).toHaveText('Sunday lesson notes');
  expect(state.sends).toHaveLength(1);
});

test('formatting toolbar supports lists, undo/redo, clear formatting and keyboard navigation', async ({
  page,
}) => {
  await mailbox(page);
  await enter(page);
  await page.getByRole('button', { name: 'Compose', exact: true }).click();
  const dialog = compose(page),
    body = dialog.getByRole('textbox', { name: 'Message', exact: true });
  const toolbar = dialog.getByRole('toolbar', { name: 'Message formatting' });
  await body.fill('Bring your workbook');
  await body.press('ControlOrMeta+a');
  await toolbar.getByRole('button', { name: 'Numbered list', exact: true }).click();
  await expect(body.locator('ol li')).toHaveText('Bring your workbook');
  await toolbar.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(body.locator('ol')).toHaveCount(0);
  await toolbar.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(body.locator('ol li')).toHaveText('Bring your workbook');
  await toolbar.getByRole('button', { name: 'Clear formatting', exact: true }).click();
  await expect(body.locator('ol, ul, strong, em, u, a')).toHaveCount(0);
  await toolbar.getByRole('button', { name: 'Bulleted list', exact: true }).click();
  await expect(body.locator('ul li')).toHaveText('Bring your workbook');
  await toolbar.getByRole('button', { name: 'Bold', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(toolbar.getByRole('button', { name: 'Italic', exact: true })).toBeFocused();
  await page.keyboard.press('End');
  await expect(toolbar.getByRole('button', { name: 'Redo', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(body).toBeFocused();
  await body.press('ControlOrMeta+a');
  await body.press('ControlOrMeta+b');
  await expect(body.locator('strong')).toHaveText('Bring your workbook');
  await toolbar.getByRole('button', { name: 'Insert link', exact: true }).click();
  await dialog.getByLabel('Link address', { exact: true }).press('Escape');
  await expect(dialog.getByRole('group', { name: 'Insert or edit a link' })).toHaveCount(0);
  await expect(body).toBeFocused();
  await expect(dialog.getByRole('group', { name: 'Unsaved email changes' })).toHaveCount(0);
  await toolbar.getByRole('button', { name: 'Insert link', exact: true }).click();
  await expect(dialog.getByRole('group', { name: 'Insert or edit a link' })).toBeVisible();
  await body.fill('A revised lesson note');
  await expect(dialog.getByRole('group', { name: 'Insert or edit a link' })).toHaveCount(0);
  await expect(body).toHaveText('A revised lesson note');
});

test('pasted formatting is inert and large Unicode text cannot be saved', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('tracking.invalid')) external.push(request.url());
  });
  const state = await mailbox(page);
  await enter(page);
  await page.getByRole('button', { name: 'Compose', exact: true }).click();
  const dialog = compose(page),
    body = dialog.getByRole('textbox', { name: 'Message', exact: true });
  await body.fill('');
  await body.evaluate((element) => {
    const clipboard = new DataTransfer();
    clipboard.setData(
      'text/html',
      '<p><strong>Useful lesson note</strong></p><a href="javascript:alert(1)">Unsafe link</a><a href="https://example.test/resource">Resource</a><img src="https://tracking.invalid/pixel"><iframe src="https://tracking.invalid/frame"></iframe><style>body{background:url(https://tracking.invalid/css)}</style><script>window.__pasteExecuted=true</script><svg onload="window.__pasteExecuted=true"></svg>',
    );
    clipboard.setData('text/plain', 'Useful lesson note');
    element.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }),
    );
  });
  await expect(body.locator('strong')).toHaveText('Useful lesson note');
  await expect(body.locator('img,iframe,style,script,svg,[onload],[onclick]')).toHaveCount(0);
  await expect(body.locator('a')).toHaveCount(1);
  await expect(body.locator('a')).toHaveAttribute('href', 'https://example.test/resource');
  await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Draft saved.');
  const html = state.owner.get('admin')?.drafts[0].message.html || '';
  expect(html).toContain('<strong>Useful lesson note</strong>');
  expect(html).not.toMatch(/tracking\.invalid|javascript:|<script|<svg|<iframe/);
  expect(external).toEqual([]);
  expect(
    await page.evaluate(() => (window as unknown as { __pasteExecuted?: boolean }).__pasteExecuted),
  ).toBeUndefined();
  const contentBeforeLargePaste = await body.innerText();
  await body.evaluate((element) => {
    const clipboard = new DataTransfer();
    clipboard.setData(
      'text/html',
      '<p>' + 'x'.repeat(1024 * 1024) + '</p><img src="https://tracking.invalid/oversize">',
    );
    clipboard.setData('text/plain', 'Oversized formatting');
    element.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }),
    );
  });
  await expect(dialog.getByRole('alert')).toContainText('This paste is too large');
  expect(await body.innerText()).toBe(contentBeforeLargePaste);
  expect(external).toEqual([]);
  await body.evaluate((element) => {
    const clipboard = new DataTransfer();
    clipboard.setData(
      'text/html',
      '<div>'.repeat(110) + '<strong>Preserve this text</strong>' + '</div>'.repeat(110),
    );
    clipboard.setData('text/plain', 'Preserve this text');
    element.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }),
    );
  });
  await expect(dialog.getByRole('alert')).toContainText('This formatting is too complex');
  expect(await body.innerText()).toBe(contentBeforeLargePaste);
  await body.fill('ا'.repeat(100001));
  await expect(dialog.getByRole('alert')).toContainText('Message is too long');
  await expect(dialog.getByRole('button', { name: 'Save draft', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Send email', exact: true })).toBeDisabled();
  expect(state.sends).toHaveLength(0);
});
