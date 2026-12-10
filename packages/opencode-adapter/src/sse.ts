// Split on lines so CRLF and UTF-8 can cross transport chunk boundaries.
export async function* frames(response: Response, signal?: AbortSignal): AsyncGenerator<unknown> {
  if (!response.body || !/^text\/event-stream(?:;|$)/i.test(response.headers.get('content-type') ?? ''))
    throw new Error('Expected an OpenCode event stream')
  const reader = response.body.getReader()
  const cancel = () => {
    void reader.cancel().catch(() => {})
  }
  signal?.addEventListener('abort', cancel, { once: true })
  const decoder = new TextDecoder()
  let rest = ''
  let data = ''
  try {
    while (!signal?.aborted) {
      const chunk = await reader.read()
      if (chunk.done) break
      rest += decoder.decode(chunk.value, { stream: true })
      let end: number
      while ((end = rest.indexOf('\n')) >= 0) {
        const line = rest.slice(0, end).replace(/\r$/, '')
        rest = rest.slice(end + 1)
        if (line === '') {
          if (data) yield JSON.parse(data)
          data = ''
        } else if (line.startsWith('data:')) {
          data += (data ? '\n' : '') + line.slice(5).replace(/^ /, '')
        }
      }
      if (rest.length + data.length > 16 * 1024 * 1024) throw new Error('OpenCode event exceeds limit')
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
