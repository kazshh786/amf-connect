/** Text is capped by encoded bytes, including when it contains Urdu or Arabic. */
export const MAIL_TEXT_MAX_BYTES = 200_000;
export const MAIL_HTML_MAX_BYTES = 1024 * 1024;
// Leave room for the new reply above a long quoted email.
export const MAIL_QUOTE_MAX_BYTES = 180_000;
const encoder = new TextEncoder();
export const mailTextBytes = (text: string) => encoder.encode(text).byteLength;

/** Require explicit, safe link schemes in drafts and pasted content. */
export function safeMailLink(value: string): string | null {
  const href = value.trim();
  if (!/^(https?:\/\/|mailto:)/i.test(href) || /[\u0000-\u0020\u007f-\u009f]/.test(href))
    return null;
  try {
    const url = new URL(href);
    if (url.protocol === 'mailto:') return url.pathname ? href : null;
    return url.hostname && !url.username && !url.password ? href : null;
  } catch {
    return null;
  }
}

/** A legacy plain-text draft must never be interpreted as HTML. */
export function mailTextToHtml(text: string): string {
  return (
    '<p>' +
    text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\r\n?/g, '\n')
      .replace(/\n/g, '<br>') +
    '</p>'
  );
}

/**
 * Use an inert template before Tiptap parses pasted or saved HTML. Resource
 * elements are never attached to a live document or handed to the editor.
 * The server separately applies the authoritative outgoing-mail sanitizer.
 */
export function safeEditorHtml(html: string, checkComplexity = false): string {
  const template = document.createElement('template');
  template.innerHTML = html;
  const result = document.createElement('template');
  const allowed = new Set([
    'p',
    'br',
    'strong',
    'em',
    'u',
    's',
    'ul',
    'ol',
    'li',
    'blockquote',
    'a',
  ]);
  const discard = new Set([
    'script',
    'style',
    'iframe',
    'object',
    'embed',
    'svg',
    'math',
    'template',
    'form',
    'input',
    'button',
    'link',
    'meta',
    'base',
    'video',
    'audio',
    'source',
    'img',
    'picture',
    'canvas',
    'noscript',
  ]);
  // Iterate rather than recurse, so nested unsupported wrappers can be
  // flattened without truncating their text or overflowing the call stack.
  const pending = Array.from(template.content.childNodes)
    .reverse()
    .map((source) => ({
      source,
      destination: result.content as Node,
      depth: 0,
    }));
  let elements = 0;
  while (pending.length) {
    const { source, destination, depth } = pending.pop()!;
    if (source.nodeType === Node.TEXT_NODE) {
      destination.appendChild(document.createTextNode(source.textContent || ''));
      continue;
    }
    if (!(source instanceof Element)) continue;
    elements++;
    if (checkComplexity && (depth >= 40 || elements > 10_000))
      throw new Error(
        'This formatting is too complex to paste. Paste as plain text or use a smaller section.',
      );
    const sourceTag = source.tagName.toLowerCase();
    if (discard.has(sourceTag)) continue;
    const tag =
      ({ b: 'strong', i: 'em', strike: 's', div: 'p' } as Record<string, string>)[sourceTag] ||
      sourceTag;
    const element = allowed.has(tag) ? document.createElement(tag) : null;
    if (element && tag === 'a') {
      const href = safeMailLink(source.getAttribute('href') || '');
      if (href) element.setAttribute('href', href);
    }
    if (element && tag === 'ol') {
      const start = source.getAttribute('start');
      if (start && /^\d{1,5}$/.test(start) && Number(start) >= 1)
        element.setAttribute('start', start);
    }
    if (element) destination.appendChild(element);
    for (const child of Array.from(source.childNodes).reverse())
      pending.push({ source: child, destination: element || destination, depth: depth + 1 });
  }
  return result.innerHTML;
}

export function shortenMailQuote(text: string): string {
  if (mailTextBytes(text) <= MAIL_QUOTE_MAX_BYTES) return text;
  const marker = '\n\n[Original message shortened for this draft.]';
  const budget = MAIL_QUOTE_MAX_BYTES - mailTextBytes(marker);
  let length = 0;
  let bytes = 0;
  // Iteration is by Unicode code point, so an emoji's surrogate pair remains whole.
  for (const point of text) {
    const next = mailTextBytes(point);
    if (bytes + next > budget) break;
    bytes += next;
    length += point.length;
  }
  return text.slice(0, length) + marker;
}
