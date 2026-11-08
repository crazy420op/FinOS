// AES-256-GCM Credential Encryption/Decryption
// Uses only node:crypto, 32-byte key, AAD, key version
// No password KDF unless using node:crypto pbkdf2Sync with strong documented parameters

import { createCipheriv, createDecipheriv, randomBytes, pbkdf2Sync } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // 96 bits - recommended for GCM
const TAG_LENGTH = 16; // 128 bits
const KEY_LENGTH = 32; // 256 bits
const PBKDF2_ITERATIONS = 600000; // OWASP 2024 recommendation for PBKDF2-SHA256
const PBKDF2_HASH = 'sha256';

export interface SealOptions {
  /** Additional Authenticated Data - binds ciphertext to context (e.g., key version, business ID) */
  aad?: string;
  /** Key rotation identifier */
  keyVersion?: string;
}

export interface OpenResult {
  /** Decrypted data */
  data: Buffer;
  /** AAD that was used (if provided during seal) */
  aad?: string;
  /** Key version that was used (if provided during seal) */
  keyVersion?: string;
}

/**
 * Seal sensitive credential data with AES-256-GCM
 * @param data - Data to encrypt (Buffer or string)
 * @param key - 32-byte (256-bit) symmetric key
 * @param options - Additional options for AAD and key versioning
 * @returns Base64-encoded ciphertext with version:iv:tag:ciphertext format
 * @throws Error if key is not 32 bytes
 */
export function seal(data: Buffer | string, key: Buffer, options: SealOptions = {}): string {
  if (key.length !== KEY_LENGTH) {
    throw new Error(`Key must be ${KEY_LENGTH} bytes (${KEY_LENGTH * 8} bits), got ${key.length}`);
  }

  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);

  const aad = options.aad ? Buffer.from(options.aad, 'utf8') : undefined;
  const keyVersion = options.keyVersion ? Buffer.from(options.keyVersion, 'utf8') : undefined;

  if (aad) {
    cipher.setAAD(aad);
  }

  const input = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
  const ciphertext = Buffer.concat([cipher.update(input), cipher.final()]);
  const tag = cipher.getAuthTag();

  // Pack format: version(1):keyVersionLength(1):keyVersion:aadLength(2):aad:iv:tag:ciphertext
  // Version 2 includes keyVersion and aad in the sealed payload for self-contained decryption
  const parts: Buffer[] = [];
  parts.push(Buffer.from([2])); // version 2

  if (keyVersion) {
    parts.push(Buffer.from([keyVersion.length]));
    parts.push(keyVersion);
  } else {
    parts.push(Buffer.from([0]));
  }

  if (aad) {
    const aadLenBuf = Buffer.alloc(2);
    aadLenBuf.writeUInt16BE(aad.length, 0);
    parts.push(aadLenBuf);
    parts.push(aad);
  } else {
    parts.push(Buffer.from([0, 0]));
  }

  parts.push(iv);
  parts.push(tag);
  parts.push(ciphertext);

  return Buffer.concat(parts).toString('base64');
}

/**
 * Open sealed credential data
 * @param sealed - Base64-encoded sealed data (version 1 or 2)
 * @param key - 32-byte (256-bit) symmetric key
 * @param aad - Optional AAD for verification (must match if provided during seal)
 * @returns Decrypted data and metadata
 * @throws Error if decryption fails (tampered data, wrong key, wrong AAD)
 */
export function open(sealed: string, key: Buffer, aad?: string): OpenResult {
  if (key.length !== KEY_LENGTH) {
    throw new Error(`Key must be ${KEY_LENGTH} bytes (${KEY_LENGTH * 8} bits), got ${key.length}`);
  }

  const packed = Buffer.from(sealed, 'base64');
  if (packed.length < 1 + IV_LENGTH + TAG_LENGTH) {
    throw new Error('Sealed data too short');
  }

  const version = packed.readUInt8(0);
  let offset = 1;

  let sealedKeyVersion: string | undefined;
  let sealedAad: string | undefined;

  if (version === 1) {
    // Legacy format: iv:tag:ciphertext (no keyVersion, no aad in payload)
    const iv = packed.slice(offset, offset + IV_LENGTH);
    offset += IV_LENGTH;
    const tag = packed.slice(offset, offset + TAG_LENGTH);
    offset += TAG_LENGTH;
    const ciphertext = packed.slice(offset);

    return decrypt(ciphertext, key, iv, tag, aad);
  }

  if (version === 2) {
    // New format with keyVersion and aad embedded
    // keyVersionLength (1 byte)
    const keyVersionLength = packed.readUInt8(offset);
    offset += 1;
    if (keyVersionLength > 0) {
      sealedKeyVersion = packed.slice(offset, offset + keyVersionLength).toString('utf8');
      offset += keyVersionLength;
    }

    // aadLength (2 bytes, big-endian)
    const aadLength = packed.readUInt16BE(offset);
    offset += 2;
    if (aadLength > 0) {
      sealedAad = packed.slice(offset, offset + aadLength).toString('utf8');
      offset += aadLength;
    }

    const iv = packed.slice(offset, offset + IV_LENGTH);
    offset += IV_LENGTH;
    const tag = packed.slice(offset, offset + TAG_LENGTH);
    offset += TAG_LENGTH;
    const ciphertext = packed.slice(offset);

    // Verify AAD matches if both provided
    if (aad && sealedAad && aad !== sealedAad) {
      throw new Error('AAD mismatch: provided AAD does not match sealed AAD');
    }

    // Use sealed AAD if caller didn't provide one
    const effectiveAad = aad ?? sealedAad;

    return decrypt(ciphertext, key, iv, tag, effectiveAad, sealedKeyVersion);
  }

  throw new Error(`Unsupported sealed format version: ${version}`);
}

/** Internal decryption helper */
function decrypt(
  ciphertext: Buffer,
  key: Buffer,
  iv: Buffer,
  tag: Buffer,
  aad?: string,
  keyVersion?: string
): OpenResult {
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);

  if (aad) {
    decipher.setAAD(Buffer.from(aad, 'utf8'));
  }

  const data = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

  return { data, aad, keyVersion };
}

/**
 * Derive a 32-byte encryption key from a secret using PBKDF2-SHA256
 * @param secret - Secret string or buffer (e.g., master key from environment)
 * @param salt - Unique salt per business/credential (min 16 bytes recommended)
 * @param iterations - PBKDF2 iterations (default: 600,000 per OWASP 2024)
 * @returns 32-byte Buffer suitable for AES-256-GCM
 * @throws Error if iterations < 100000
 */
export function deriveKey(
  secret: string | Buffer,
  salt: string | Buffer,
  iterations = 600000
): Buffer {
  if (iterations < 100000) {
    throw new Error('PBKDF2 iterations must be at least 100,000');
  }

  const secretBuf = Buffer.isBuffer(secret) ? secret : Buffer.from(secret, 'utf8');
  const saltBuf = Buffer.isBuffer(salt) ? salt : Buffer.from(salt, 'utf8');

  if (saltBuf.length < 16) {
    throw new Error('Salt must be at least 16 bytes');
  }

  return pbkdf2Sync(secretBuf, saltBuf, iterations, 32, 'sha256');
}

/**
 * Generate a cryptographically secure random salt
 * @param length - Salt length in bytes (default: 32)
 * @returns Random salt Buffer
 */
export function generateSalt(length = 32): Buffer {
  return randomBytes(length);
}

/**
 * Generate a cryptographically secure 32-byte encryption key
 * @returns 32-byte Buffer
 */
export function generateKey(): Buffer {
  return randomBytes(32);
}