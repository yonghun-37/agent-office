// Split on lines so CRLF and UTF-8 can cross transport chunk boundaries.
export async function* frames(response: Response): AsyncGenerator<unknown> {
  if (!response.body || !/^text\/event-stream(?:;|$)/i.test(response.headers.get('content-type') ?? ''))
    throw new Error('Expected an OpenCode event stream')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  let data = ''
  try {
    while (true) {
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
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
