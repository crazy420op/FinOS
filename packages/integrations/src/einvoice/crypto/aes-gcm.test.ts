// AES-256-GCM Crypto Utilities Tests
// Vitest imports

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { seal, open, deriveKey, generateSalt, generateKey } from './aes-gcm.js';

describe('AES-256-GCM Crypto', () => {
  // 32 bytes = 256 bits for AES-256
  const testKey = Buffer.from('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 'hex'); // 32 bytes
  const testData = 'Sensitive credential data';

  describe('seal/open roundtrip', () => {
    it('should encrypt and decrypt data', () => {
      const sealed = seal(testData, testKey);
      const opened = open(sealed, testKey);
      expect(opened.data.toString()).toBe(testData);
    });

    it('should encrypt and decrypt Buffer data', () => {
      const data = Buffer.from('Binary data with special chars: \x00\x01\x02');
      const sealed = seal(data, testKey);
      const opened = open(sealed, testKey);
      expect(opened.data).toEqual(data);
    });

    it('should support AAD (Additional Authenticated Data)', () => {
      const aad = 'credential-version-1';
      const sealed = seal(testData, testKey, { aad });
      const opened = open(sealed, testKey, aad);
      expect(opened.aad).toBe(aad);
      expect(opened.data.toString()).toBe(testData);
    });

    it('should support key version in sealed payload', () => {
      const keyVersion = 'key-v2';
      const aad = 'business-123';
      const sealed = seal(testData, testKey, { aad, keyVersion });
      const opened = open(sealed, testKey, aad);
      expect(opened.keyVersion).toBe(keyVersion);
      expect(opened.aad).toBe(aad);
      expect(opened.data.toString()).toBe(testData);
    });

    it('should reject tampered data', () => {
      const sealed = seal(testData, testKey);
      // Tamper with the last character
      const tampered = sealed.slice(0, -1) + (sealed.slice(-1) === 'A' ? 'B' : 'A');
      expect(() => open(tampered, testKey)).toThrow();
    });

    it('should reject wrong key', () => {
      const sealed = seal(testData, testKey);
      const wrongKey = Buffer.from('fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210', 'hex');
      expect(() => open(sealed, wrongKey)).toThrow();
    });

    it('should reject wrong AAD', () => {
      const aad = 'correct-aad';
      const sealed = seal(testData, testKey, { aad });
      expect(() => open(sealed, testKey, 'wrong-aad')).toThrow();
    });

    it('should use sealed AAD when caller does not provide one', () => {
      const aad = 'sealed-aad';
      const sealed = seal(testData, testKey, { aad });
      // Don't provide AAD to open - should use sealed AAD
      const opened = open(sealed, testKey);
      expect(opened.aad).toBe(aad);
      expect(opened.data.toString()).toBe(testData);
    });
  });

  describe('key derivation', () => {
    it('should derive key from secret string', () => {
      const salt = generateSalt(16);
      const derived = deriveKey('secret', salt);
      expect(derived).toBeInstanceOf(Buffer);
      expect(derived.length).toBe(32);
    });

    it('should derive key from Buffer secret', () => {
      const salt = generateSalt(16);
      const derived = deriveKey(Buffer.from('secret'), salt);
      expect(derived.length).toBe(32);
    });

    it('should derive same key for same inputs', () => {
      const salt = generateSalt(16);
      const key1 = deriveKey('secret', salt);
      const key2 = deriveKey('secret', salt);
      expect(key1).toEqual(key2);
    });

    it('should derive different keys for different salts', () => {
      const salt1 = generateSalt(16);
      const salt2 = generateSalt(16);
      const key1 = deriveKey('secret', salt1);
      const key2 = deriveKey('secret', salt2);
      expect(key1).not.toEqual(key2);
    });

    it('should derive different keys for different secrets', () => {
      const salt = generateSalt(16);
      const key1 = deriveKey('secret1', salt);
      const key2 = deriveKey('secret2', salt);
      expect(key1).not.toEqual(key2);
    });

    it('should throw on insufficient iterations', () => {
      const salt = generateSalt(16);
      expect(() => deriveKey('secret', salt, 50000)).toThrow('iterations must be at least 100,000');
    });

    it('should throw on short salt', () => {
      expect(() => deriveKey('secret', 'short')).toThrow('Salt must be at least 16 bytes');
    });
  });

  describe('key generation', () => {
    it('should generate 32-byte key', () => {
      const key = generateKey();
      expect(key).toBeInstanceOf(Buffer);
      expect(key.length).toBe(32);
    });

    it('should generate different keys each call', () => {
      const key1 = generateKey();
      const key2 = generateKey();
      expect(key1).not.toEqual(key2);
    });
  });

  describe('salt generation', () => {
    it('should generate 32-byte salt by default', () => {
      const salt = generateSalt();
      expect(salt).toBeInstanceOf(Buffer);
      expect(salt.length).toBe(32);
    });

    it('should generate salt of specified length', () => {
      const salt = generateSalt(16);
      expect(salt.length).toBe(16);
    });

    it('should generate different salts each call', () => {
      const salt1 = generateSalt();
      const salt2 = generateSalt();
      expect(salt1).not.toEqual(salt2);
    });
  });

  describe('error handling', () => {
    it('should throw on non-32-byte key for seal', () => {
      const shortKey = Buffer.from('short');
      expect(() => seal(testData, shortKey)).toThrow('Key must be 32 bytes');
    });

    it('should throw on non-32-byte key for open', () => {
      const shortKey = Buffer.from('short');
      const sealed = seal(testData, testKey);
      expect(() => open(sealed, shortKey)).toThrow('Key must be 32 bytes');
    });

    it('should throw on corrupted sealed data', () => {
      expect(() => open('not-base64!', testKey)).toThrow();
    });

    it('should throw on too-short sealed data', () => {
      const short = Buffer.from([1, 2, 3]).toString('base64');
      expect(() => open(short, testKey)).toThrow('Sealed data too short');
    });

    it('should throw on unsupported version', () => {
      // Version 99 with minimum required length (1 + IV_LENGTH + TAG_LENGTH = 29 bytes)
      const packed = Buffer.concat([
        Buffer.from([99]), // version 99
        Buffer.alloc(12), // iv (12 bytes)
        Buffer.alloc(16), // tag (16 bytes)
        Buffer.from('data'), // ciphertext
      ]);
      expect(() => open(packed.toString('base64'), testKey)).toThrow('Unsupported sealed format version');
    });
  });
});