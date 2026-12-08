import assert from 'node:assert/strict';
import test from 'node:test';
import { readAskEvents, answerMarkup } from '../src/ask-stream.ts';

test('private SSE preserves split UTF-8 and CRLF, ignores keepalives and ends on done', async () => {
  const bytes = new TextEncoder().encode(': hello\r\n\r\nevent: answer\r\ndata: {"text":\r\ndata: "한글"}\r\n\r\nevent: done\ndata: {"status":"completed"}\n\n');
  const events = [];
  const stream = new ReadableStream({ start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close(); } });
  await readAskEvents(stream, (name, data) => events.push([name, data]));
  assert.deepEqual(events, [['answer', { text: '한글' }], ['done', { status: 'completed' }]]);
});

test('a lost stream cannot silently complete the session', async () => {
  await assert.rejects(readAskEvents(new Response('event: queued\ndata: {"id":"a","position":2}\n\n').body, () => {}));
});

test('markdown treats HTML as text and never embeds external images or active links', () => {
  const html = answerMarkup('<video src="//example.com/private"></video>\n\n![test](https://example.com/private)\n\n[run](javascript:alert%281%29)\n\n**완료**');
  assert.doesNotMatch(html, /<(video|img)\b|href="javascript:/i);
  assert.match(html, /&lt;video/);
  assert.match(html, /<strong>완료<\/strong>/);
});

test('answer keeps the verdict lines on separate lines', () => {
  const html = answerMarkup('판정: 이상 확인\n의심 공정: FINAL TEST\n근거 요약: 99.1%');
  assert.equal((html.match(/<br>/g) ?? []).length, 2);
});
