import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAIL_MAX_HTML_BYTES,
  MAIL_MAX_TEXT_BYTES,
  normalizeOutgoingMailDraft,
  sanitizeOutgoingMailHtml,
} from '../src/mail-content.js';
import { MailProviderError } from '../src/mail-provider-types.js';
import type { MailDraftInput } from '../../../packages/contracts/src/mail.js';

const draft = (
  html?: string,
  text = 'An untrusted client-supplied alternative',
): MailDraftInput => ({
  to: ['parent@example.invalid'],
  cc: [],
  bcc: [],
  subject: 'Sunday',
  text,
  attachments: [],
  ...(html === undefined ? {} : { html }),
});
const limited = (error: unknown) => error instanceof MailProviderError && error.kind === 'limit';

test('outgoing rich text has one canonical readable body, including lists, quotes and link destinations', () => {
  const input = draft(
    '<p>Hello <strong>teacher</strong> &amp; family.<br>Next <em>line</em>, <u>underlined</u> and <s>old</s>.</p>' +
      '<ul><li>Bring a workbook</li><li>Arrive early</li></ul>' +
      '<ol start="3"><li>Read</li><li>Reflect</li></ol>' +
      '<blockquote><p>A reminder.</p></blockquote>' +
      '<p><a href="https://example.invalid/guide">Guide</a> and <a href="mailto:teacher@example.invalid">Email us</a></p>',
  );
  const output = normalizeOutgoingMailDraft(input);
  assert.equal(
    output.text,
    'Hello teacher & family.\nNext line, underlined and old.\n\n' +
      ' * Bring a workbook\n * Arrive early\n\n 3. Read\n 4. Reflect\n\n' +
      '> A reminder.\n\nGuide [https://example.invalid/guide] and Email us [teacher@example.invalid]',
  );
  assert.match(output.html!, /<strong>teacher<\/strong>/);
  assert.match(output.html!, /<em>line<\/em>.*<u>underlined<\/u>.*<s>old<\/s>/);
  assert.deepEqual(normalizeOutgoingMailDraft(output), output);
  assert.equal(input.text, 'An untrusted client-supplied alternative');
  assert.deepEqual(
    normalizeOutgoingMailDraft(draft('<p>اردو العربية 👋</p>')).text,
    'اردو العربية 👋',
  );
});

test('outgoing HTML removes active content and resources while keeping only the small formatting vocabulary', () => {
  const output = normalizeOutgoingMailDraft(
    draft(
      '<p id="private" class="tracking" style="color:red;background:url(https://tracker.invalid)">Good ' +
        '<b onclick="attack()">bold</b> <i>italic</i> <strike>old</strike></p>' +
        '<script>scriptSecret()</script><style>.tracking{background:red}</style>' +
        '<img src="https://tracker.invalid/pixel" onerror="attack()">' +
        '<svg><a href="https://tracker.invalid">svgSecret</a></svg>' +
        '<math><mtext>mathSecret</mtext></math><iframe><p>iframeSecret</p></iframe>' +
        '<object data="https://tracker.invalid">objectSecret</object>' +
        '<template><p>templateSecret</p></template><form><button>buttonSecret</button></form>' +
        '<a href="javascript:attack()" target="_blank" rel="opener">unlinked</a>',
    ),
  );
  assert.equal(output.html, '<p>Good <strong>bold</strong> <em>italic</em> <s>old</s></p>unlinked');
  assert.equal(output.text, 'Good bold italic old\n\nunlinked');
  assert.doesNotMatch(
    output.html! + output.text,
    /tracker|Secret|attack|class=|style=|id=|target=|rel=/i,
  );
});

test('outgoing links reject executable, relative, credential-bearing and obfuscated destinations', () => {
  for (const href of [
    'javascript:alert(1)',
    'java&#x73;cript:alert(1)',
    'java&#10;script:alert(1)',
    'data:text/html,attack',
    'vbscript:attack',
    'ftp://example.invalid',
    '//example.invalid',
    '\\\\example.invalid',
    '/relative',
    '#section',
    'https://user:password@example.invalid',
    'http://user@example.invalid',
    'https://example.invalid/\u0085hidden',
    'mailto:',
    'https://',
  ]) {
    const html = sanitizeOutgoingMailHtml(`<a href="${href}">Readable label</a>`);
    assert.equal(html, 'Readable label', href);
  }
  assert.equal(
    sanitizeOutgoingMailHtml(
      '<a href="https://example.invalid/path?a=1&amp;b=2" class="x">Website</a>',
    ),
    '<a href="https://example.invalid/path?a=1&amp;b=2">Website</a>',
  );
  assert.equal(
    sanitizeOutgoingMailHtml('<a href="mailto:teacher@example.invalid?subject=Sunday">Email</a>'),
    '<a href="mailto:teacher@example.invalid?subject=Sunday">Email</a>',
  );
});

test('outgoing ordered lists retain safe starts and discard unsupported numbering attributes', () => {
  assert.equal(
    sanitizeOutgoingMailHtml('<ol start="7" reversed type="i"><li>Item</li></ol>'),
    '<ol start="7"><li>Item</li></ol>',
  );
  assert.match(sanitizeOutgoingMailHtml('<ol start="99999"><li>Item</li></ol>'), /start="99999"/);
  for (const start of ['1', '0', '-1', '100000', '1e5', '2.5', 'Infinity'])
    assert.equal(
      sanitizeOutgoingMailHtml(`<ol start="${start}"><li>Item</li></ol>`),
      '<ol><li>Item</li></ol>',
    );
});

test('plain-only legacy drafts remain exact and do not turn literal markup into HTML', () => {
  const input = draft(undefined, '  Hello\n<p>This is literal plain text.</p>\n');
  const output = normalizeOutgoingMailDraft(input);
  assert.deepEqual(output, input);
  assert.equal(Object.hasOwn(output, 'html'), false);
  const escaped = normalizeOutgoingMailDraft(
    draft('<p>&lt;img src="https://example.invalid"&gt;</p>'),
  );
  assert.equal(escaped.text, '<img src="https://example.invalid">');
  assert.doesNotMatch(escaped.html!, /<img/i);
});

test('outgoing bounds cover UTF-8 input, sanitizer expansion and the generated plain alternative', () => {
  assert.throws(() => sanitizeOutgoingMailHtml('x'.repeat(MAIL_MAX_HTML_BYTES + 1)), limited);
  assert.throws(() => sanitizeOutgoingMailHtml('ا'.repeat(MAIL_MAX_HTML_BYTES / 2 + 1)), limited);
  assert.throws(() => sanitizeOutgoingMailHtml('&'.repeat(250_000)), limited);
  assert.throws(
    () => normalizeOutgoingMailDraft(draft('<p>' + 'ا'.repeat(100_001) + '</p>', '')),
    limited,
  );
  assert.throws(
    () => normalizeOutgoingMailDraft(draft(undefined, 'x'.repeat(MAIL_MAX_TEXT_BYTES + 1))),
    limited,
  );
  assert.equal(
    Buffer.byteLength(
      normalizeOutgoingMailDraft(draft('<p>' + 'ا'.repeat(100_000) + '</p>', '')).text,
    ),
    MAIL_MAX_TEXT_BYTES,
  );
});

test('outgoing complexity is rejected instead of silently truncating the plain alternative', () => {
  assert.throws(
    () => sanitizeOutgoingMailHtml('<strong>'.repeat(41) + 'keep' + '</strong>'.repeat(41)),
    limited,
  );
  assert.throws(() => sanitizeOutgoingMailHtml('<p>keep</p>'.repeat(10_001)), limited);
  const output = normalizeOutgoingMailDraft(
    draft('<p>Item</p>'.repeat(6_000) + '<p>Final sentence.</p>'),
  );
  assert.equal(output.text.match(/Item/g)?.length, 6_000);
  assert.ok(output.text.endsWith('Final sentence.'));
  assert.doesNotMatch(output.text, /\.\.\./);
});
