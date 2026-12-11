import { randomBytes } from 'node:crypto'
import { HttpError } from './transport.js'

interface Grant {
  target: string
  etag: string
  expires: number
}

// Keep grants in the runtime for the project whose native file was confirmed.
export class PermissionConfirmations {
  private readonly grants = new Map<string, Grant>()

  issue(target: string, etag: string) {
    const now = Date.now()
    for (const [token, grant] of this.grants) if (grant.expires <= now) this.grants.delete(token)
    if (this.grants.size >= 256) throw new HttpError(429, '잠시 후 관리자 비밀번호를 다시 확인하세요.')
    const token = randomBytes(32).toString('base64url')
    this.grants.set(token, { target, etag, expires: now + 60000 })
    return token
  }

  consume(token: unknown, target: string, etag: string) {
    const key = typeof token === 'string' ? token : ''
    const grant = this.grants.get(key)
    if (!grant || grant.target !== target || grant.etag !== etag || grant.expires <= Date.now())
      throw new HttpError(403, '이 권한을 저장하려면 관리자 비밀번호를 다시 확인하세요.', 'confirmationToken')
    this.grants.delete(key)
  }
}
