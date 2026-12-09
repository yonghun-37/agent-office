import MarkdownIt from 'markdown-it';

// No embedded HTML or passive network requests in either public speech or a private answer.
const markdown = new MarkdownIt({ html: false, breaks: true }).disable('image');
export function answerMarkup(text: string) { return markdown.render(text); }

type Listener = (event: string, data: Record<string, unknown>) => void;

export async function readAskEvents(body: ReadableStream<Uint8Array>, receive: Listener) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let name = '';
  let lines: string[] = [];
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error('응답 연결이 끊겼습니다.');
      buffer += chunk.value;
      let end: number;
      while ((end = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, end).replace(/\r$/, '');
        buffer = buffer.slice(end + 1);
        if (line.startsWith('event:')) name = line.slice(6).trim();
        else if (line.startsWith('data:')) lines.push(line.slice(5).replace(/^ /, ''));
        else if (!line) {
          if (name && lines.length) {
            const data = JSON.parse(lines.join('\n'));
            if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('잘못된 응답입니다.');
            receive(name, data);
            if (name === 'done') return;
          }
          name = '';
          lines = [];
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
