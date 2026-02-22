import * as crypto from 'node:crypto'
import argon2 from 'argon2'

/**
 * Encryption parameters
 */
export interface EncryptionParams {
  /** Cipher algorithm */
  cipher: 'aes-256-gcm'
  /** KDF algorithm */
  kdf: 'argon2id'
  /** Salt for KDF (random, stored with ciphertext) */
  salt: Uint8Array
  /** Nonce/IV for AES-GCM (random, stored with ciphertext) */
  nonce: Uint8Array
  /** Auth tag from AES-GCM */
  authTag: Uint8Array
}

/**
 * Encrypted data with metadata
 */
export interface EncryptedData {
  /** Encrypted content */
  ciphertext: Uint8Array
  /** Encryption parameters (needed for decryption) */
  params: EncryptionParams
}

/**
 * KDF parameters for Argon2id
 */
export interface KdfParams {
  /** Memory cost in KB (default: 65536 = 64MB) */
  memory?: number
  /** Time cost / iterations (default: 3) */
  iterations?: number
  /** Parallelism (default: 4) */
  parallelism?: number
}

const DEFAULT_KDF_PARAMS: Required<KdfParams> = {
  memory: 65536,
  iterations: 3,
  parallelism: 4,
}

/**
 * Derive an encryption key from a passphrase using Argon2id
 */
export async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
  params: KdfParams = {},
): Promise<Uint8Array> {
  const { memory, iterations, parallelism } = { ...DEFAULT_KDF_PARAMS, ...params }

  const key = await argon2.hash(passphrase, {
    type: argon2.argon2id,
    salt: Buffer.from(salt),
    memoryCost: memory,
    timeCost: iterations,
    parallelism,
    hashLength: 32, // 256 bits for AES-256
    raw: true,
  })

  return new Uint8Array(key)
}

/**
 * Generate a random salt for KDF
 */
export function generateSalt(): Uint8Array {
  return crypto.randomBytes(32)
}

/**
 * Generate a random nonce for AES-GCM
 */
export function generateNonce(): Uint8Array {
  return crypto.randomBytes(12) // 96 bits for AES-GCM
}

/**
 * Encrypt data with AES-256-GCM
 */
export async function encrypt(
  plaintext: Uint8Array,
  passphrase: string,
  kdfParams?: KdfParams,
): Promise<EncryptedData> {
  // Generate random salt and nonce
  const salt = generateSalt()
  const nonce = generateNonce()

  // Derive key from passphrase
  const key = await deriveKey(passphrase, salt, kdfParams)

  // Encrypt with AES-256-GCM
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce)
  const encrypted = Buffer.concat([
    cipher.update(plaintext),
    cipher.final(),
  ])
  const authTag = cipher.getAuthTag()

  return {
    ciphertext: new Uint8Array(encrypted),
    params: {
      cipher: 'aes-256-gcm',
      kdf: 'argon2id',
      salt,
      nonce,
      authTag: new Uint8Array(authTag),
    },
  }
}

/**
 * Decrypt data with AES-256-GCM
 */
export async function decrypt(
  encrypted: EncryptedData,
  passphrase: string,
  kdfParams?: KdfParams,
): Promise<Uint8Array> {
  const { ciphertext, params } = encrypted

  if (params.cipher !== 'aes-256-gcm') {
    throw new Error(`Unsupported cipher: ${params.cipher}`)
  }

  if (params.kdf !== 'argon2id') {
    throw new Error(`Unsupported KDF: ${params.kdf}`)
  }

  // Derive key from passphrase using stored salt
  const key = await deriveKey(passphrase, params.salt, kdfParams)

  // Decrypt with AES-256-GCM
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, params.nonce)
  decipher.setAuthTag(params.authTag)

  try {
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ])
    return new Uint8Array(decrypted)
  } catch (err) {
    throw new Error('Decryption failed: invalid passphrase or corrupted data')
  }
}

/**
 * Serialize encrypted data to a single buffer for storage
 * Format: [salt(32)][nonce(12)][authTag(16)][ciphertext(...)]
 */
export function serializeEncrypted(encrypted: EncryptedData): Uint8Array {
  const { ciphertext, params } = encrypted
  const totalLength = 32 + 12 + 16 + ciphertext.length

  const result = new Uint8Array(totalLength)
  let offset = 0

  result.set(params.salt, offset)
  offset += 32

  result.set(params.nonce, offset)
  offset += 12

  result.set(params.authTag, offset)
  offset += 16

  result.set(ciphertext, offset)

  return result
}

/**
 * Deserialize encrypted data from storage format
 */
export function deserializeEncrypted(data: Uint8Array): EncryptedData {
  if (data.length < 60) {
    throw new Error('Invalid encrypted data: too short')
  }

  let offset = 0

  const salt = data.slice(offset, offset + 32)
  offset += 32

  const nonce = data.slice(offset, offset + 12)
  offset += 12

  const authTag = data.slice(offset, offset + 16)
  offset += 16

  const ciphertext = data.slice(offset)

  return {
    ciphertext,
    params: {
      cipher: 'aes-256-gcm',
      kdf: 'argon2id',
      salt,
      nonce,
      authTag,
    },
  }
}

/**
 * Check if a passphrase meets minimum requirements
 */
export function validatePassphrase(passphrase: string): { valid: boolean; error?: string } {
  if (passphrase.length < 8) {
    return { valid: false, error: 'Passphrase must be at least 8 characters' }
  }
  return { valid: true }
}
