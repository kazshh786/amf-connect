/** Text is capped by encoded bytes, including when it contains Urdu or Arabic. */
export const MAIL_TEXT_MAX_BYTES = 200_000;
// Leave room for the new reply above a long quoted email.
export const MAIL_QUOTE_MAX_BYTES = 180_000;
const encoder = new TextEncoder();
export const mailTextBytes = (text: string) => encoder.encode(text).byteLength;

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
