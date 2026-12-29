import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAIL_QUOTE_MAX_BYTES,
  MAIL_TEXT_MAX_BYTES,
  mailTextBytes,
  shortenMailQuote,
} from '../apps/web/src/mail-text';

test('email quote shortening limits Urdu/Arabic by UTF-8 bytes and reserves reply space', () => {
  const text = 'السلام علیکم — اردو سبق\n'.repeat(20_000);
  assert.ok(text.length < mailTextBytes(text));
  const quote = shortenMailQuote(text);
  assert.ok(mailTextBytes(quote) <= MAIL_QUOTE_MAX_BYTES);
  assert.ok(MAIL_TEXT_MAX_BYTES - mailTextBytes(quote) >= 20_000);
  assert.ok(quote.endsWith('[Original message shortened for this draft.]'));
  assert.equal(mailTextBytes('ا'.repeat(100_001)) > MAIL_TEXT_MAX_BYTES, true);
});

test('email quotes preserve complete Unicode points and leave short text unchanged', () => {
  const short = 'السلام علیکم 🌙';
  assert.equal(shortenMailQuote(short), short);
  const quote = shortenMailQuote('🌙'.repeat(60_000));
  assert.ok(mailTextBytes(quote) <= MAIL_QUOTE_MAX_BYTES);
  assert.equal(new TextDecoder().decode(new TextEncoder().encode(quote)), quote);
  assert.equal(quote.includes('\uFFFD'), false);
  assert.equal(shortenMailQuote('a'.repeat(MAIL_QUOTE_MAX_BYTES)).length, MAIL_QUOTE_MAX_BYTES);
});
