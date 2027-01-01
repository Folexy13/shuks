import crypto from 'node:crypto';
import { env } from '../config/env.js';

const KEY_VERSION = 'v1';

function getEncryptionKey(hexKey = env.encryptionKeyHex): Buffer {
  return Buffer.from(hexKey, 'hex');
}

export interface EncryptedBlob {
  ciphertext: Buffer;
  ivHex: string;
  authTagHex: string;
  keyVersion: string;
}

export function encryptBufferAes256Gcm(plaintext: Buffer, hexKey = env.encryptionKeyHex): EncryptedBlob {
  const key = getEncryptionKey(hexKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext,
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    keyVersion: KEY_VERSION,
  };
}

export function decryptBufferAes256Gcm(
  ciphertext: Buffer,
  ivHex: string,
  authTagHex: string,
  hexKey = env.encryptionKeyHex
): Buffer {
  const key = getEncryptionKey(hexKey);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function encryptTextPii(value: string): string {
  const { ciphertext, ivHex, authTagHex, keyVersion } = encryptBufferAes256Gcm(
    Buffer.from(value, 'utf8')
  );
  return `${keyVersion}:${ivHex}:${authTagHex}:${ciphertext.toString('base64')}`;
}

export function decryptTextPii(encoded: string): string {
  if (!encoded) return '';
  const parts = encoded.split(':');
  if (parts.length !== 4) return '';
  const [, ivHex, authTagHex, payloadB64] = parts;
  const plain = decryptBufferAes256Gcm(Buffer.from(payloadB64, 'base64'), ivHex, authTagHex);
  return plain.toString('utf8');
}

export function hmacPhoneOrIdentifier(value: string, secret = env.phoneHmacSecret): string {
  return crypto
    .createHmac('sha256', secret)
    .update(value.trim().toLowerCase())
    .digest('hex');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateSecureToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

export function generateNumericOtp(): string {
  return String(crypto.randomInt(100000, 999999));
}

export function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Magic-byte inspection for KYC documents (JPEG, PNG, PDF) + strict 5 MB cap.
 */
export function validateKycBinary(
  buffer: Buffer,
  declaredMime: 'image/jpeg' | 'image/png' | 'application/pdf'
): { valid: boolean; reason?: string } {
  const MAX_BYTES = 5 * 1024 * 1024;
  if (buffer.length === 0) {
    return { valid: false, reason: 'Document payload is empty' };
  }
  if (buffer.length > MAX_BYTES) {
    return { valid: false, reason: 'Document exceeds 5 MB maximum size' };
  }

  if (declaredMime === 'image/jpeg') {
    const ok = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    return ok ? { valid: true } : { valid: false, reason: 'Invalid JPEG magic bytes' };
  }
  if (declaredMime === 'image/png') {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ok = buffer.length >= 8 && buffer.subarray(0, 8).equals(sig);
    return ok ? { valid: true } : { valid: false, reason: 'Invalid PNG magic bytes' };
  }
  if (declaredMime === 'application/pdf') {
    const ok = buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    return ok ? { valid: true } : { valid: false, reason: 'Invalid PDF magic bytes' };
  }

  return { valid: false, reason: 'Unsupported MIME type' };
}
