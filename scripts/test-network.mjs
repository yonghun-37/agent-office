import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { spawnOpenCode, stopChild } from './opencode-process.mjs'

export const host = '127.0.0.1'

export async function listen(server) {
  server.listen(0, host)
  await once(server, 'listening')
  return serverUrl(server)
}

export function serverUrl(server) {
  return `http://${host}:${server.address().port}`
}

export async function startOpenCode(binary, options) {
  const child = spawnOpenCode(binary, ['serve', '--hostname', host, '--port', '0', '--log-level', 'error'], {
    ...options, stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stderr.resume()
  const lines = createInterface({ input: child.stdout })
  const timer = AbortSignal.timeout(15000)
  try {
    return await new Promise((resolve, reject) => {
      const fail = () => reject(new Error('OpenCode did not announce its loopback address'))
      timer.addEventListener('abort', fail, { once: true })
      child.once('error', reject)
      lines.once('close', fail)
      lines.on('line', line => {
        const match = /^server listening on (http:\/\/127\.0\.0\.1:[1-9]\d*)\s*$/.exec(line)
        if (match) resolve({ child, url: match[1] })
      })
    })
  } catch (error) {
    await stopChild(child)
    throw error
  } finally {
    lines.close()
    child.stdout.resume()
  }
}
