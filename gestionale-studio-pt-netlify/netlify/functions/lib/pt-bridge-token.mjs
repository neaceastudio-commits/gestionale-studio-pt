import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export const validPtClientId = (value) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);

function key(secret) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('Collegamento Baiobit non configurato.');
  return createHash('sha256').update(secret).digest();
}

const purposeData = (purpose) => Buffer.from(`neacea-pt-baiobit/v1/${purpose}`);

export function sealPtTicket(purpose, claims, secret, now = Date.now()) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv);
  cipher.setAAD(purposeData(purpose));
  const exp = now + (purpose === 'report' ? 30_000 : 600_000);
  const data = Buffer.concat([cipher.update(JSON.stringify({ ...claims, exp }), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

export function openPtTicket(purpose, ticket, secret, now = Date.now()) {
  if (typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{45,3000}$/.test(ticket)) return null;
  const ticketKey = key(secret);
  try {
    const raw = Buffer.from(ticket, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', ticketKey, raw.subarray(0, 12));
    decipher.setAAD(purposeData(purpose));
    decipher.setAuthTag(raw.subarray(12, 28));
    const claims = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
    return validPtClientId(claims?.clientId) && Number.isFinite(claims.exp) && claims.exp > now ? claims : null;
  } catch {
    return null;
  }
}
