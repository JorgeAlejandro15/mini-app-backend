import { randomBytes } from 'node:crypto';

export function generateSlug(): string {
  return randomBytes(16).toString('base64url');
}
