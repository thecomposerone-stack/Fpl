// FPL EDGE — Encrypted In-Memory SecureSessionStore Implementation
// Encrypts each account's session payload independently with AES-256-GCM (Web Crypto API).
// Zero plaintext cookies/tokens are ever written to localStorage, sessionStorage, Firestore, or logs.

import type { SecureSessionStore } from './auth.contract';

interface EncryptedEntry {
  keyId: number;
  ivBase64: string;
  cipherBase64: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  return Buffer.from(bytes).toString('base64');
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const buf = Buffer.from(b64, 'base64');
  const out = new Uint8Array(new ArrayBuffer(buf.length));
  out.set(buf);
  return out;
}

function getSubtleCrypto(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c || !c.subtle) {
    throw new Error('WEB_CRYPTO_UNAVAILABLE');
  }
  return c.subtle;
}

function assertValidAccountId(accountId: number): void {
  if (!Number.isInteger(accountId) || accountId <= 0) {
    throw new Error('INVALID_ACCOUNT_ID');
  }
}

export class EncryptedMemorySessionStore implements SecureSessionStore {
  // Strictly isolated per-account encrypted envelopes (never persisted plaintext)
  private readonly vault = new Map<number, EncryptedEntry>();
  private readonly keyPromise: Promise<CryptoKey>;

  constructor() {
    this.keyPromise = getSubtleCrypto().generateKey(
      { name: 'AES-GCM', length: 256 },
      false, // non-extractable key!
      ['encrypt', 'decrypt']
    );
  }

  /** Encrypts rawSessionPayload into a serialized AES-256-GCM envelope bound to accountId via AAD. */
  async encryptForAccount(accountId: number, rawPayload: string): Promise<string> {
    assertValidAccountId(accountId);
    const key = await this.keyPromise;
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(rawPayload);
    const aad = new TextEncoder().encode(`fpl-edge-acct:${accountId}`);
    const cipherBuf = await getSubtleCrypto().encrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      key,
      encoded
    );
    const env: EncryptedEntry = {
      keyId: accountId,
      ivBase64: bytesToBase64(iv),
      cipherBase64: bytesToBase64(new Uint8Array(cipherBuf)),
    };
    return JSON.stringify(env);
  }

  /** Decrypts an AES-256-GCM envelope verifying that it belongs strictly to accountId. */
  async decryptForAccount(accountId: number, encryptedPayload: string): Promise<string | null> {
    assertValidAccountId(accountId);
    try {
      const env = JSON.parse(encryptedPayload) as EncryptedEntry;
      if (!env || env.keyId !== accountId || !env.ivBase64 || !env.cipherBase64) {
        return null;
      }
      const key = await this.keyPromise;
      const iv = base64ToBytes(env.ivBase64);
      const cipher = base64ToBytes(env.cipherBase64);
      const aad = new TextEncoder().encode(`fpl-edge-acct:${accountId}`);
      const plainBuf = await getSubtleCrypto().decrypt(
        { name: 'AES-GCM', iv, additionalData: aad },
        key,
        cipher
      );
      return new TextDecoder().decode(plainBuf);
    } catch {
      return null;
    }
  }

  async saveSession(accountId: number, encryptedPayload: string): Promise<void> {
    assertValidAccountId(accountId);
    const parsed = JSON.parse(encryptedPayload) as EncryptedEntry;
    if (!parsed || parsed.keyId !== accountId || !parsed.ivBase64 || !parsed.cipherBase64) {
      throw new Error('ENVELOPE_ACCOUNT_MISMATCH');
    }
    this.vault.set(accountId, parsed);
  }

  async getSession(accountId: number): Promise<string | null> {
    assertValidAccountId(accountId);
    const env = this.vault.get(accountId);
    return env ? JSON.stringify(env) : null;
  }

  async deleteSession(accountId: number): Promise<void> {
    assertValidAccountId(accountId);
    this.vault.delete(accountId);
  }

  async hasAccount(accountId: number): Promise<boolean> {
    if (!Number.isInteger(accountId) || accountId <= 0) return false;
    return this.vault.has(accountId);
  }
}
