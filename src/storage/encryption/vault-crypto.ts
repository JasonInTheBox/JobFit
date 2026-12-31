import { z } from 'zod';

export const VAULT_VERSION = 1 as const;
export const DEFAULT_PBKDF2_ITERATIONS = 600_000;
export const MIN_PBKDF2_ITERATIONS = 100_000;
export const MAX_PBKDF2_ITERATIONS = 5_000_000;
export const MIN_PASSPHRASE_LENGTH = 12;
export const MAX_PASSPHRASE_LENGTH = 1024;
const SALT_BYTE_LENGTH = 16;
const IV_BYTE_LENGTH = 12;
const GCM_TAG_MIN_BYTE_LENGTH = 16;
const DEK_BYTE_LENGTH = 32;

export class VaultCryptoError extends Error {
  readonly code:
    'WEAK_PASSPHRASE' | 'INVALID_PASSPHRASE' | 'CORRUPT_CIPHERTEXT' | 'INVALID_ENVELOPE';

  constructor(
    code: 'WEAK_PASSPHRASE' | 'INVALID_PASSPHRASE' | 'CORRUPT_CIPHERTEXT' | 'INVALID_ENVELOPE',
    message: string,
  ) {
    super(message);
    this.name = 'VaultCryptoError';
    this.code = code;
  }
}

export const VaultMetadataSchema = z.object({
  vaultVersion: z.literal(VAULT_VERSION),
  kdf: z.literal('PBKDF2'),
  hash: z.literal('SHA-256'),
  iterations: z.number().int().min(MIN_PBKDF2_ITERATIONS).max(MAX_PBKDF2_ITERATIONS),
  salt: z.string().min(1),
  wrappedDek: z.string().min(1),
  wrappedDekIv: z.string().min(1),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type VaultMetadata = z.infer<typeof VaultMetadataSchema>;

/**
 * Versioned ciphertext envelope for JSON vault records.
 * Security invariant: AAD is intentionally NEVER stored inside the envelope;
 * decrypt always recomputes expected AAD from the caller's (storeName, recordId)
 * slot to prevent cross-record ciphertext substitution.
 */
export const EncryptedEnvelopeSchema = z.object({
  vaultVersion: z.literal(VAULT_VERSION),
  algorithm: z.literal('AES-GCM'),
  iv: z.string().min(1),
  ciphertext: z.string().min(1),
});
export type EncryptedEnvelope = z.infer<typeof EncryptedEnvelopeSchema>;

export interface EncryptedBinaryEnvelope {
  vaultVersion: typeof VAULT_VERSION;
  algorithm: 'AES-GCM';
  iv: Uint8Array;
  ciphertext: Uint8Array;
}

export interface VaultRecordSlot {
  storeName: string;
  recordId: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  let binary: string;
  try {
    binary = atob(b64);
  } catch {
    throw new VaultCryptoError('INVALID_ENVELOPE', 'Malformed Base64 payload in vault envelope.');
  }
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBufferBytes(input: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(input.byteLength));
  copy.set(input);
  return copy;
}

/**
 * Length-prefixed canonical AAD encoding prevents delimiter collisions
 * (e.g. a recordId containing ":" cannot spoof another store/record pair).
 */
export function buildCanonicalAad(parts: ReadonlyArray<string | number>): Uint8Array<ArrayBuffer> {
  const encoded = parts
    .map((part) => {
      const s = String(part);
      return `${s.length}:${s}`;
    })
    .join('|');
  return toArrayBufferBytes(textEncoder.encode(encoded));
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buf = new Uint8Array(new ArrayBuffer(length));
  crypto.getRandomValues(buf);
  return buf;
}

export function validatePassphraseStrength(passphrase: string): void {
  if (passphrase.trim().length === 0 || passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new VaultCryptoError(
      'WEAK_PASSPHRASE',
      `Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} non-whitespace characters long.`,
    );
  }
  if (passphrase.length > MAX_PASSPHRASE_LENGTH) {
    throw new VaultCryptoError(
      'WEAK_PASSPHRASE',
      `Passphrase must not exceed ${MAX_PASSPHRASE_LENGTH} characters.`,
    );
  }
}

function validateIterations(iterations: number): number {
  if (
    !Number.isInteger(iterations) ||
    iterations < MIN_PBKDF2_ITERATIONS ||
    iterations > MAX_PBKDF2_ITERATIONS
  ) {
    throw new VaultCryptoError(
      'INVALID_ENVELOPE',
      `PBKDF2 iterations must be an integer between ${MIN_PBKDF2_ITERATIONS} and ${MAX_PBKDF2_ITERATIONS}.`,
    );
  }
  return iterations;
}

async function deriveKek(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<CryptoKey> {
  const passphraseBytes = toArrayBufferBytes(textEncoder.encode(passphrase));
  try {
    const baseKey = await crypto.subtle.importKey(
      'raw',
      passphraseBytes,
      { name: 'PBKDF2' },
      false,
      ['deriveKey'],
    );

    return await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  } finally {
    passphraseBytes.fill(0);
  }
}

const DEK_WRAP_AAD = buildCanonicalAad(['jobfit', 'vault', 'dek', VAULT_VERSION, 'AES-GCM']);

export async function createVaultMaterial(
  passphrase: string,
  options?: { iterations?: number; now?: string },
): Promise<{ metadata: VaultMetadata; dekBytes: Uint8Array<ArrayBuffer> }> {
  validatePassphraseStrength(passphrase);

  const iterations = validateIterations(options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS);
  const now = options?.now ?? new Date().toISOString();
  const salt = randomBytes(SALT_BYTE_LENGTH);
  const dekBytes = randomBytes(DEK_BYTE_LENGTH);
  const kek = await deriveKek(passphrase, salt, iterations);

  const wrappedDekIv = randomBytes(IV_BYTE_LENGTH);
  const wrappedDekBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: wrappedDekIv, additionalData: DEK_WRAP_AAD },
    kek,
    dekBytes,
  );

  const metadata: VaultMetadata = {
    vaultVersion: VAULT_VERSION,
    kdf: 'PBKDF2',
    hash: 'SHA-256',
    iterations,
    salt: bytesToBase64(salt),
    wrappedDek: bytesToBase64(new Uint8Array(wrappedDekBuf)),
    wrappedDekIv: bytesToBase64(wrappedDekIv),
    createdAt: now,
    updatedAt: now,
  };

  return { metadata, dekBytes };
}

export async function unlockVaultMaterial(
  passphrase: string,
  metadata: VaultMetadata,
): Promise<Uint8Array<ArrayBuffer>> {
  const parsed = VaultMetadataSchema.safeParse(metadata);
  if (!parsed.success) {
    throw new VaultCryptoError('INVALID_ENVELOPE', 'Vault metadata is invalid or corrupted.');
  }

  const salt = base64ToBytes(parsed.data.salt);
  const wrappedDekIv = base64ToBytes(parsed.data.wrappedDekIv);
  const wrappedDek = base64ToBytes(parsed.data.wrappedDek);
  if (
    salt.byteLength < SALT_BYTE_LENGTH ||
    wrappedDekIv.byteLength !== IV_BYTE_LENGTH ||
    wrappedDek.byteLength < DEK_BYTE_LENGTH + GCM_TAG_MIN_BYTE_LENGTH
  ) {
    throw new VaultCryptoError('INVALID_ENVELOPE', 'Vault metadata binary lengths are invalid.');
  }
  const kek = await deriveKek(passphrase, salt, parsed.data.iterations);

  try {
    // Authenticated AES-GCM unwrap serves as passphrase verification with zero key reuse.
    const rawDek = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: wrappedDekIv, additionalData: DEK_WRAP_AAD },
      kek,
      wrappedDek,
    );
    const dekBytes = toArrayBufferBytes(new Uint8Array(rawDek));
    if (dekBytes.byteLength !== DEK_BYTE_LENGTH) {
      throw new VaultCryptoError('CORRUPT_CIPHERTEXT', 'Unwrapped DEK has unexpected length.');
    }
    return dekBytes;
  } catch (err) {
    if (err instanceof VaultCryptoError) throw err;
    throw new VaultCryptoError('INVALID_PASSPHRASE', 'Incorrect vault passphrase.');
  }
}

export async function rotateVaultPassphrase(
  dekBytes: Uint8Array,
  newPassphrase: string,
  previousMetadata: VaultMetadata,
  options?: { iterations?: number; now?: string },
): Promise<VaultMetadata> {
  validatePassphraseStrength(newPassphrase);

  const iterations = validateIterations(options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS);
  const now = options?.now ?? new Date().toISOString();
  const newSalt = randomBytes(SALT_BYTE_LENGTH);
  const newKek = await deriveKek(newPassphrase, newSalt, iterations);
  const newIv = randomBytes(IV_BYTE_LENGTH);

  const dekCopy = toArrayBufferBytes(dekBytes);
  try {
    const wrappedDekBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: newIv, additionalData: DEK_WRAP_AAD },
      newKek,
      dekCopy,
    );

    return {
      vaultVersion: VAULT_VERSION,
      kdf: 'PBKDF2',
      hash: 'SHA-256',
      iterations,
      salt: bytesToBase64(newSalt),
      wrappedDek: bytesToBase64(new Uint8Array(wrappedDekBuf)),
      wrappedDekIv: bytesToBase64(newIv),
      createdAt: previousMetadata.createdAt,
      updatedAt: now,
    };
  } finally {
    dekCopy.fill(0);
  }
}

export async function importOperationalDek(dekBytes: Uint8Array): Promise<CryptoKey> {
  const dekCopy = toArrayBufferBytes(dekBytes);
  try {
    return await crypto.subtle.importKey('raw', dekCopy, { name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
  } finally {
    dekCopy.fill(0);
  }
}

function buildRecordAad(slot: VaultRecordSlot, vaultVersion: number): Uint8Array<ArrayBuffer> {
  return buildCanonicalAad(['jobfit', slot.storeName, slot.recordId, vaultVersion, 'AES-GCM']);
}

export async function encryptJsonRecord<T>(
  dekKey: CryptoKey,
  slot: VaultRecordSlot,
  value: T,
): Promise<EncryptedEnvelope> {
  const iv = randomBytes(IV_BYTE_LENGTH);
  const plaintext = toArrayBufferBytes(textEncoder.encode(JSON.stringify(value)));
  const aad = buildRecordAad(slot, VAULT_VERSION);

  try {
    const ciphertextBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      dekKey,
      plaintext,
    );

    return {
      vaultVersion: VAULT_VERSION,
      algorithm: 'AES-GCM',
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(ciphertextBuf)),
    };
  } finally {
    plaintext.fill(0);
  }
}

export async function decryptJsonRecord<TSchema extends z.ZodType>(
  dekKey: CryptoKey,
  slot: VaultRecordSlot,
  rawEnvelope: unknown,
  schema: TSchema,
): Promise<z.infer<TSchema>> {
  const parsedEnv = EncryptedEnvelopeSchema.safeParse(rawEnvelope);
  if (!parsedEnv.success) {
    throw new VaultCryptoError('INVALID_ENVELOPE', 'Stored encrypted record envelope is invalid.');
  }

  const envelope = parsedEnv.data;
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  if (iv.byteLength !== IV_BYTE_LENGTH || ciphertext.byteLength < GCM_TAG_MIN_BYTE_LENGTH) {
    throw new VaultCryptoError(
      'INVALID_ENVELOPE',
      'Stored ciphertext IV or tag length is invalid.',
    );
  }
  const expectedAad = buildRecordAad(slot, envelope.vaultVersion);

  let plaintextBuf: ArrayBuffer;
  try {
    plaintextBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: expectedAad },
      dekKey,
      ciphertext,
    );
  } catch {
    throw new VaultCryptoError(
      'CORRUPT_CIPHERTEXT',
      `Failed to decrypt record ${slot.storeName}/${slot.recordId}.`,
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(textDecoder.decode(plaintextBuf));
  } catch {
    throw new VaultCryptoError('CORRUPT_CIPHERTEXT', 'Decrypted vault payload is not valid JSON.');
  }

  const validated = schema.safeParse(json);
  if (!validated.success) {
    throw new VaultCryptoError(
      'INVALID_ENVELOPE',
      `Decrypted record ${slot.storeName}/${slot.recordId} failed schema validation.`,
    );
  }

  return validated.data;
}

export async function encryptBinaryBlob(
  dekKey: CryptoKey,
  slot: VaultRecordSlot,
  bytes: Uint8Array,
): Promise<EncryptedBinaryEnvelope> {
  const iv = randomBytes(IV_BYTE_LENGTH);
  const aad = buildRecordAad(slot, VAULT_VERSION);
  const plaintextCopy = toArrayBufferBytes(bytes);
  try {
    const ciphertextBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      dekKey,
      plaintextCopy,
    );

    return {
      vaultVersion: VAULT_VERSION,
      algorithm: 'AES-GCM',
      iv,
      ciphertext: new Uint8Array(ciphertextBuf),
    };
  } finally {
    plaintextCopy.fill(0);
  }
}

function toCrossRealmUint8Array(value: unknown): Uint8Array<ArrayBuffer> | null {
  // Cross-realm structured clones (IndexedDB / Workers / jsdom) may not pass
  // `instanceof Uint8Array`, so check ArrayBuffer.isView / ArrayBuffer instead.
  if (ArrayBuffer.isView(value)) {
    const out = new Uint8Array(new ArrayBuffer(value.byteLength));
    out.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    return out;
  }
  if (value instanceof ArrayBuffer) {
    const out = new Uint8Array(new ArrayBuffer(value.byteLength));
    out.set(new Uint8Array(value));
    return out;
  }
  return null;
}

export async function decryptBinaryBlob(
  dekKey: CryptoKey,
  slot: VaultRecordSlot,
  rawEnvelope: unknown,
): Promise<Uint8Array> {
  if (!rawEnvelope || typeof rawEnvelope !== 'object') {
    throw new VaultCryptoError('INVALID_ENVELOPE', 'Stored binary ciphertext envelope is invalid.');
  }
  const envelope = rawEnvelope as Partial<EncryptedBinaryEnvelope>;
  const iv = toCrossRealmUint8Array(envelope.iv);
  const ciphertext = toCrossRealmUint8Array(envelope.ciphertext);

  if (
    envelope.vaultVersion !== VAULT_VERSION ||
    envelope.algorithm !== 'AES-GCM' ||
    !iv ||
    !ciphertext ||
    iv.byteLength !== IV_BYTE_LENGTH ||
    ciphertext.byteLength < GCM_TAG_MIN_BYTE_LENGTH
  ) {
    throw new VaultCryptoError('INVALID_ENVELOPE', 'Stored binary ciphertext envelope is invalid.');
  }

  const expectedAad = buildRecordAad(slot, envelope.vaultVersion);
  try {
    const plaintextBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: expectedAad,
      },
      dekKey,
      ciphertext,
    );
    return new Uint8Array(plaintextBuf);
  } catch {
    throw new VaultCryptoError(
      'CORRUPT_CIPHERTEXT',
      `Failed to decrypt binary blob ${slot.storeName}/${slot.recordId}.`,
    );
  }
}
