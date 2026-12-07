import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const sourceRoot = fileURLToPath(new URL('../../assets/sources/', import.meta.url));

export function checkSourceHash(bytes, expected, name) {
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (hash !== expected) throw new Error(`Unexpected SHA-256 for ${name}: ${hash} (expected ${expected})`);
}
