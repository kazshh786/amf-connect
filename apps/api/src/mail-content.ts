import sanitizeHtml from 'sanitize-html';
import { compile as compileText } from 'html-to-text';
import type { MailDraftInput } from '../../../packages/contracts/src/mail.js';
import { MailProviderError } from './mail-provider-types.js';

export const MAIL_MAX_HTML_BYTES = 1024 * 1024;
export const MAIL_MAX_TEXT_BYTES = 200_000;
const MAX_ELEMENTS = 10_000;
const MAX_DEPTH = 40;

// The sanitizer rejects content beyond these structural bounds first. The
// converter's bounds are deliberately higher, so it never silently truncates
// an accepted outgoing message or logs a fragment of private content.
const outgoingPlainText = compileText({
  wordwrap: false,
  limits: {
    maxInputLength: MAIL_MAX_HTML_BYTES,
    maxDepth: MAX_DEPTH + 5,
    maxChildNodes: MAX_ELEMENTS * 3 + 1,
  },
  selectors: [{ selector: 'a', options: { hideLinkHrefIfSameAsText: true } }],
});

function limit(condition: boolean, message: string): asserts condition {
  if (!condition) throw new MailProviderError('limit', message);
}

function linkTarget(value: string | undefined): string | undefined {
  const href = value?.trim();
  if (!href || /[\u0000-\u0020\u007f-\u009f]/.test(href)) return undefined;
  if (!/^(https?:\/\/|mailto:)/i.test(href)) return undefined;
  try {
    const url = new URL(href);
    if (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname &&
      !url.username &&
      !url.password
    )
      return url.href;
    if (url.protocol === 'mailto:' && url.pathname) return url.href;
  } catch {
    // A malformed destination becomes ordinary, unlinked text.
  }
  return undefined;
}

/** Outgoing formatting is deliberately narrower than the received-mail reader. */
export function sanitizeOutgoingMailHtml(value: string): string {
  limit(
    typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= MAIL_MAX_HTML_BYTES,
    'Keep the formatted email body within 1 MiB.',
  );
  let elements = 0;
  let depth = 0;
  const html = sanitizeHtml(value, {
    allowedTags: ['p', 'br', 'strong', 'em', 'u', 's', 'ul', 'ol', 'li', 'blockquote', 'a'],
    allowedAttributes: { a: ['href'], ol: ['start'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
    parseStyleAttributes: false,
    disallowedTagsMode: 'discard',
    nonTextTags: [
      'script',
      'style',
      'textarea',
      'option',
      'xmp',
      'noscript',
      'template',
      'svg',
      'math',
      'iframe',
      'object',
      'embed',
      'head',
      'title',
      'form',
      'button',
      'select',
      'canvas',
      'audio',
      'video',
    ],
    transformTags: {
      b: 'strong',
      i: 'em',
      strike: 's',
      a: (_tag, attributes): sanitizeHtml.Tag => {
        const href = linkTarget(attributes.href);
        return { tagName: 'a', attribs: href ? { href } : {} };
      },
      ol: (_tag, attributes): sanitizeHtml.Tag => {
        const value = attributes.start || '';
        const start =
          /^[1-9]\d{0,4}$/.test(value) && Number(value) > 1 ? String(Number(value)) : undefined;
        return { tagName: 'ol', attribs: start ? { start } : {} };
      },
    },
    exclusiveFilter: (frame) => (frame.tag === 'a' && !frame.attribs.href ? 'excludeTag' : false),
    onOpenTag() {
      elements++;
      depth++;
      limit(
        elements <= MAX_ELEMENTS && depth <= MAX_DEPTH,
        'This formatted email is too complex. Simplify its formatting and try again.',
      );
    },
    onCloseTag() {
      depth--;
    },
    enforceHtmlBoundary: false,
    parser: { lowerCaseTags: true },
  }).trim();
  limit(
    Buffer.byteLength(html, 'utf8') <= MAIL_MAX_HTML_BYTES,
    'Keep the formatted email body within 1 MiB.',
  );
  return html;
}

/** Keeps legacy plain drafts exact; rich drafts have one authoritative body. */
export function normalizeOutgoingMailDraft(message: MailDraftInput): MailDraftInput {
  limit(
    typeof message.text === 'string' &&
      Buffer.byteLength(message.text, 'utf8') <= MAIL_MAX_TEXT_BYTES,
    'Keep the plain email body within 200,000 bytes.',
  );
  if (message.html === undefined) return { ...message };
  const html = sanitizeOutgoingMailHtml(message.html);
  const text = outgoingPlainText(html);
  limit(
    Buffer.byteLength(text, 'utf8') <= MAIL_MAX_TEXT_BYTES,
    'The plain alternative exceeds 200,000 bytes. Shorten the message or its links.',
  );
  return { ...message, html, text };
}
