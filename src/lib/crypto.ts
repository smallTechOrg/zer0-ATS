import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";

/**
 * AES-256-GCM encryption for the Google tokens stored in OrgSettings.
 *
 * Key = HKDF-SHA256(SESSION_SECRET, salt "zer0-ats-google-tokens",
 * info "aes-256-gcm", 32 bytes). Rotating SESSION_SECRET therefore
 * invalidates stored tokens (decrypt() throws CryptoError).
 *
 * Payload format: `v1:<base64 iv>:<base64 ciphertext>:<base64 tag>`.
 * Plaintext is never logged.
 */

const VERSION = "v1";
const HKDF_SALT = "zer0-ats-google-tokens";
const HKDF_INFO = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;

export class CryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CryptoError";
  }
}

function deriveKey(): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new CryptoError("SESSION_SECRET must be set and at least 32 characters");
  }
  return Buffer.from(hkdfSync("sha256", secret, HKDF_SALT, HKDF_INFO, KEY_BYTES));
}

export function encrypt(plain: string): string {
  const key = deriveKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64"), ciphertext.toString("base64"), tag.toString("base64")].join(":");
}

export function decrypt(payload: string): string {
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new CryptoError("Invalid encrypted payload format");
  }
  const [, ivB64, ctB64, tagB64] = parts;
  let iv: Buffer;
  let ciphertext: Buffer;
  let tag: Buffer;
  try {
    iv = Buffer.from(ivB64, "base64");
    ciphertext = Buffer.from(ctB64, "base64");
    tag = Buffer.from(tagB64, "base64");
  } catch {
    throw new CryptoError("Invalid encrypted payload encoding");
  }
  if (iv.length !== IV_BYTES || tag.length !== 16) {
    throw new CryptoError("Invalid encrypted payload format");
  }
  const key = deriveKey();
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    // Wrong key (SESSION_SECRET rotated) or tampered payload.
    throw new CryptoError("Decryption failed — authentication tag mismatch");
  }
}
