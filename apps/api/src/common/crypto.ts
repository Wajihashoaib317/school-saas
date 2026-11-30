import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'crypto';
import { hash, verify } from '@node-rs/argon2';
import { config } from '../config';

const master = Buffer.from(config.ENCRYPTION_MASTER_KEY, 'base64');

/** argon2id with OWASP-recommended parameters. */
export const hashPassword = (password: string) =>
  hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 });

export const verifyPassword = async (hashValue: string, password: string) => {
  try {
    return await verify(hashValue, password);
  } catch {
    return false;
  }
};

/** A real hash to compare against when the user does not exist (keeps timing uniform). */
let dummyHash: Promise<string> | null = null;
export const getDummyHash = () => (dummyHash ??= hashPassword('dummy-password-for-timing-0'));

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/** Per-tenant data key derived from the master key (HKDF), so one school's key never decrypts another's data. */
const tenantKey = (scope: string) =>
  Buffer.from(hkdfSync('sha256', master, Buffer.from(scope), Buffer.from('school-saas-field-v1'), 32));

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encryptField(scope: string, plaintext: string | null | undefined): string | null {
  if (plaintext == null || plaintext === '') return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', tenantKey(scope), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function decryptField(scope: string, value: string | null | undefined): string | null {
  if (!value) return null;
  const [v, iv, tag, ct] = value.split('.');
  if (v !== 'v1') throw new Error('Unknown ciphertext version');
  const decipher = createDecipheriv('aes-256-gcm', tenantKey(scope), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}
