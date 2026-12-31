import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createVaultMaterial,
  decryptBinaryBlob,
  decryptJsonRecord,
  encryptBinaryBlob,
  encryptJsonRecord,
  importOperationalDek,
  MIN_PBKDF2_ITERATIONS,
  rotateVaultPassphrase,
  unlockVaultMaterial,
  VaultCryptoError,
} from '../../src/storage/encryption/vault-crypto';

// Use MIN_PBKDF2_ITERATIONS (100,000) in unit tests to enforce the real KDF floor
// while keeping tests fast; production defaults to 600,000 iterations.
const TEST_ITERATIONS = MIN_PBKDF2_ITERATIONS;
const GOOD_PASSPHRASE = 'correct-horse-battery-staple-2026';

describe('vault-crypto (KEK/DEK envelope encryption)', () => {
  it('rejects passphrases shorter than 12 characters, whitespace-only passphrases, and KDF downgrades', async () => {
    await expect(
      createVaultMaterial('short-pass', { iterations: TEST_ITERATIONS }),
    ).rejects.toMatchObject({ code: 'WEAK_PASSPHRASE' });

    await expect(
      createVaultMaterial('            ', { iterations: TEST_ITERATIONS }),
    ).rejects.toMatchObject({ code: 'WEAK_PASSPHRASE' });

    await expect(createVaultMaterial(GOOD_PASSPHRASE, { iterations: 1_000 })).rejects.toMatchObject(
      { code: 'INVALID_ENVELOPE' },
    );
  });

  it('creates, unlocks, rejects wrong passphrases, and rotates passphrase without changing DEK', async () => {
    const { metadata, dekBytes } = await createVaultMaterial(GOOD_PASSPHRASE, {
      iterations: TEST_ITERATIONS,
    });

    const unlockedDek = await unlockVaultMaterial(GOOD_PASSPHRASE, metadata);
    expect(unlockedDek).toEqual(dekBytes);

    await expect(
      unlockVaultMaterial('wrong-passphrase-that-fails', metadata),
    ).rejects.toBeInstanceOf(VaultCryptoError);

    const rotatedMeta = await rotateVaultPassphrase(
      dekBytes,
      'brand-new-strong-passphrase-99',
      metadata,
      { iterations: TEST_ITERATIONS },
    );

    expect(rotatedMeta.salt).not.toBe(metadata.salt);
    await expect(unlockVaultMaterial(GOOD_PASSPHRASE, rotatedMeta)).rejects.toMatchObject({
      code: 'INVALID_PASSPHRASE',
    });

    const unlockedAfterRotation = await unlockVaultMaterial(
      'brand-new-strong-passphrase-99',
      rotatedMeta,
    );
    expect(unlockedAfterRotation).toEqual(dekBytes);
  });

  it('encrypts JSON records with unique IVs and blocks cross-record AAD substitution', async () => {
    const { dekBytes } = await createVaultMaterial(GOOD_PASSPHRASE, {
      iterations: TEST_ITERATIONS,
    });
    const dekKey = await importOperationalDek(dekBytes);
    const PayloadSchema = z.object({ name: z.string(), secret: z.string() });

    const slotA = { storeName: 'vault_records', recordId: 'master_profile' };
    const slotB = { storeName: 'vault_records', recordId: 'resume:res_1' };

    const env1 = await encryptJsonRecord(dekKey, slotA, { name: 'Alex', secret: 'alpha' });
    const env2 = await encryptJsonRecord(dekKey, slotA, { name: 'Alex', secret: 'alpha' });

    // Fresh random IV on every write; envelope never stores aad.
    expect(env1.iv).not.toBe(env2.iv);
    expect('aad' in env1).toBe(false);

    const decrypted = await decryptJsonRecord(dekKey, slotA, env1, PayloadSchema);
    expect(decrypted).toEqual({ name: 'Alex', secret: 'alpha' });

    // Swapping slotA's ciphertext into slotB must fail AAD authentication.
    await expect(decryptJsonRecord(dekKey, slotB, env1, PayloadSchema)).rejects.toMatchObject({
      code: 'CORRUPT_CIPHERTEXT',
    });
  });

  it('encrypts and decrypts binary blobs without Base64 overhead and enforces AAD', async () => {
    const { dekBytes } = await createVaultMaterial(GOOD_PASSPHRASE, {
      iterations: TEST_ITERATIONS,
    });
    const dekKey = await importOperationalDek(dekBytes);
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);

    const slot = { storeName: 'resume_blobs', recordId: 'blob_1' };
    const encrypted = await encryptBinaryBlob(dekKey, slot, pdfBytes);
    expect(encrypted.iv).toBeInstanceOf(Uint8Array);
    expect(encrypted.ciphertext).toBeInstanceOf(Uint8Array);

    const decrypted = await decryptBinaryBlob(dekKey, slot, encrypted);
    expect(Array.from(decrypted)).toEqual(Array.from(pdfBytes));

    await expect(
      decryptBinaryBlob(dekKey, { storeName: 'resume_blobs', recordId: 'blob_2' }, encrypted),
    ).rejects.toMatchObject({ code: 'CORRUPT_CIPHERTEXT' });
  });
});
