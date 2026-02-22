import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as crypto from 'node:crypto'
import { getSnapshotClawDir } from '../config/index.js'

/**
 * Identity information stored in identity.json
 */
export interface Identity {
  did: string
  publicKey: string
  createdAt: string
}

/**
 * Keypair for signing
 */
export interface Keypair {
  did: string
  sign(data: Uint8Array): Promise<Uint8Array>
}

/**
 * Generate a new signing keypair using @atproto/crypto
 * Returns the DID and stores the keypair
 */
export async function generateKeypair(): Promise<Identity> {
  // Dynamic import to avoid issues if @atproto/crypto isn't installed yet
  const { Secp256k1Keypair } = await import('@atproto/crypto')

  // Generate exportable keypair
  const keypair = await Secp256k1Keypair.create({ exportable: true })
  const did = keypair.did()

  // Export the private key
  const privateKeyBytes = await keypair.export()
  const publicKeyBytes = keypair.publicKeyBytes()

  const identity: Identity = {
    did,
    publicKey: Buffer.from(publicKeyBytes).toString('base64'),
    createdAt: new Date().toISOString(),
  }

  // Store identity
  const snapshotClawDir = getSnapshotClawDir()
  await fs.mkdir(snapshotClawDir, { recursive: true })
  await fs.writeFile(
    path.join(snapshotClawDir, 'identity.json'),
    JSON.stringify(identity, null, 2) + '\n',
  )

  // Store private key (in production, this should be encrypted)
  await fs.writeFile(
    path.join(snapshotClawDir, 'signing.key'),
    Buffer.from(privateKeyBytes),
    { mode: 0o600 },
  )

  return identity
}

/**
 * Load existing identity
 */
export async function loadIdentity(): Promise<Identity | null> {
  const identityPath = path.join(getSnapshotClawDir(), 'identity.json')

  try {
    const content = await fs.readFile(identityPath, 'utf-8')
    return JSON.parse(content) as Identity
  } catch {
    return null
  }
}

/**
 * Load the signing keypair
 */
export async function loadKeypair(): Promise<Keypair> {
  const { Secp256k1Keypair } = await import('@atproto/crypto')

  const keyPath = path.join(getSnapshotClawDir(), 'signing.key')

  try {
    const keyBytes = await fs.readFile(keyPath)
    const keypair = await Secp256k1Keypair.import(keyBytes, { exportable: true })
    return {
      did: keypair.did(),
      sign: (data: Uint8Array) => keypair.sign(data),
    }
  } catch (err) {
    throw new Error('No signing key found. Run "snapshotclaw init" first.')
  }
}

/**
 * Check if identity exists
 */
export async function hasIdentity(): Promise<boolean> {
  const identity = await loadIdentity()
  return identity !== null
}
