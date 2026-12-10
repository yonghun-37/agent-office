import net from 'node:net'
import tls from 'node:tls'
import { randomUUID } from 'node:crypto'
import type { Smtp } from './settings.js'

// Read complete SMTP replies, including multi-line EHLO responses and split TCP frames.
function replies(socket: net.Socket) {
  let pending = '',
    wake: (() => void) | undefined,
    closed = false
  const ready = () => {
    wake?.()
    wake = undefined
  }
  const end = () => {
    closed = true
    ready()
  }
  const receive = (data: Buffer) => {
    pending += data.toString('latin1')
    if (pending.length > 65536) socket.destroy()
    ready()
  }
  socket.on('data', receive).on('error', end).on('close', end).on('end', end)
  return {
    async read(allowed: number[]) {
      while (true) {
        const at = pending.indexOf('\r\n')
        if (at >= 0) {
          const line = pending.slice(0, at)
          pending = pending.slice(at + 2)
          if (!/^\d{3}[ -]/.test(line)) throw new Error('Invalid SMTP reply')
          if (line[3] === '-') continue
          if (!allowed.includes(Number(line.slice(0, 3)))) throw new Error('SMTP command rejected')
          return
        }
        if (closed) throw new Error('SMTP connection closed')
        await new Promise<void>((resolve) => {
          wake = resolve
        })
      }
    },
    detach() {
      socket.off('data', receive).off('error', end).off('close', end).off('end', end)
    },
  }
}
export async function sendMail(config: Smtp, subject: string, body: string) {
  const { host, port } = config
  const tlsOptions = { host, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: true }
  let socket: net.Socket =
    config.security === 'tls' ? tls.connect({ ...tlsOptions, port }) : net.connect(port, host)
  let reader = replies(socket)
  const timeout = setTimeout(() => socket.destroy(), 10000)
  timeout.unref()
  const command = async (line: string, ...codes: number[]) => {
    socket.write(line + '\r\n')
    await reader.read(codes)
  }
  try {
    await reader.read([220])
    await command('EHLO agent-office.local', 250)
    if (config.security === 'starttls') {
      await command('STARTTLS', 220)
      reader.detach()
      socket = tls.connect({ ...tlsOptions, socket })
      reader = replies(socket)
      await command('EHLO agent-office.local', 250)
    }
    if (config.username)
      await command(
        'AUTH PLAIN ' + Buffer.from('\0' + config.username + '\0' + config.password).toString('base64'),
        235,
      )
    await command('MAIL FROM:<' + config.from + '>', 250)
    for (const address of config.to.split(',')) await command('RCPT TO:<' + address.trim() + '>', 250, 251)
    await command('DATA', 354)
    const encoded = Buffer.from(body)
      .toString('base64')
      .match(/.{1,76}/g) ?? ['']
    await command(
      [
        'Date: ' + new Date().toUTCString(),
        'Message-ID: <' + randomUUID() + '@agent-office.local>',
        'From: ' + config.from,
        'To: ' + config.to,
        'Subject: =?UTF-8?B?' + Buffer.from(subject).toString('base64') + '?=',
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: base64',
        '',
        ...encoded,
        '.',
      ].join('\r\n'),
      250,
    )
    socket.end('QUIT\r\n')
  } finally {
    clearTimeout(timeout)
    socket.destroy()
    reader.detach()
  }
}
