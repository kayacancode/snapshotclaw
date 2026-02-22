import * as fs from 'node:fs/promises'
import * as crypto from 'node:crypto'
import { CID } from 'multiformats/cid'
import type { ScannedFile, SnapshotRecord, RecordMeta } from '../collections/types.js'
import type { BlockStore } from '../storage/types.js'
import { loadKeypair, loadIdentity } from '../identity/keys.js'
import { encrypt, serializeEncrypted } from '../crypto/encryption.js'

/**
 * Commit object stored in the repository
 */
export interface Commit {
  did: string
  version: number
  data: CID // MST root
  rev: string // TID
  prev: CID | null
  message: string | null
  name: string | null
  openclawVersion: string | null
  createdAt: string
  sig: Uint8Array | null
}

/**
 * Snapshot creation result
 */
export interface SnapshotResult {
  commitCid: CID
  rev: string
  rootCid: CID
  recordCount: number
  totalSize: number
  newBlocks: number
  encryptedCount: number
}

/**
 * Create a snapshot from scanned files
 */
export async function createSnapshot(
  files: ScannedFile[],
  blockstore: BlockStore,
  options: {
    message?: string
    name?: string
    openclawVersion?: string
    prevCommit?: CID
    /** Passphrase for encrypting sensitive files */
    passphrase?: string
  } = {},
): Promise<SnapshotResult> {
  // Import @atproto/repo dynamically
  const { Repo, WriteOpAction } = await import('@atproto/repo')
  const { TID } = await import('@atproto/common')
  const { encode: cborEncode } = await import('@ipld/dag-cbor')
  const { sha256 } = await import('multiformats/hashes/sha2')

  // Load identity
  const identity = await loadIdentity()
  if (!identity) {
    throw new Error('No identity found. Run "snapshotclaw init" first.')
  }

  const keypair = await loadKeypair()
  const rev = TID.nextStr()

  // Build records from files
  const records: Map<string, SnapshotRecord> = new Map()
  let totalSize = 0
  let encryptedCount = 0

  for (const file of files) {
    let content = await fs.readFile(file.absolutePath)
    const originalChecksum = crypto.createHash('sha256').update(content).digest('hex')
    let encrypted = false

    // Encrypt sensitive files if passphrase provided
    if (file.sensitive && options.passphrase) {
      const encryptedData = await encrypt(content, options.passphrase)
      content = serializeEncrypted(encryptedData)
      encrypted = true
      encryptedCount++
    }

    const meta: RecordMeta = {
      size: file.size,
      mtime: file.mtime.toISOString(),
      mode: 0o644, // Default permissions
      encrypted,
      encoding: isTextFile(file.absolutePath) ? 'utf-8' : 'binary',
      checksum: `sha256:${originalChecksum}`,
    }

    records.set(file.path, {
      path: file.path,
      content,
      meta,
    })

    totalSize += file.size
  }

  // Create a simple MST-like structure
  // For MVP, we'll store records directly as CBOR blocks
  // and create a commit pointing to them

  const recordCids: Map<string, CID> = new Map()
  let newBlocks = 0

  // Store each record as a block
  for (const [path, record] of records) {
    const recordObject = {
      path: record.path,
      content: record.content,
      meta: record.meta,
    }

    const bytes = cborEncode(recordObject)
    const hash = await sha256.digest(bytes)
    const cid = CID.createV1(0x71, hash) // dag-cbor codec

    if (!(await blockstore.has(cid))) {
      await blockstore.put(cid, bytes)
      newBlocks++
    }

    recordCids.set(path, cid)
  }

  // Create a simple tree node containing all record CIDs
  // In a full implementation, this would be a proper MST
  const treeNode = {
    type: 'snapshotclaw-tree',
    version: 1,
    entries: Array.from(recordCids.entries()).map(([path, cid]) => ({
      path,
      cid: cid.toString(),
    })),
  }

  const treeBytes = cborEncode(treeNode)
  const treeHash = await sha256.digest(treeBytes)
  const rootCid = CID.createV1(0x71, treeHash)

  if (!(await blockstore.has(rootCid))) {
    await blockstore.put(rootCid, treeBytes)
    newBlocks++
  }

  // Create commit object
  const unsignedCommit = {
    did: identity.did,
    version: 1,
    data: rootCid.toString(),
    rev,
    prev: options.prevCommit?.toString() ?? null,
    message: options.message ?? null,
    name: options.name ?? null,
    openclawVersion: options.openclawVersion ?? null,
    createdAt: new Date().toISOString(),
  }

  // Sign the commit
  const commitBytes = cborEncode(unsignedCommit)
  const sig = await keypair.sign(commitBytes)

  const signedCommit: Commit = {
    ...unsignedCommit,
    data: rootCid,
    prev: options.prevCommit ?? null,
    sig,
  }

  // Store signed commit
  const signedCommitObject = {
    ...unsignedCommit,
    sig,
  }

  const signedCommitBytes = cborEncode(signedCommitObject)
  const commitHash = await sha256.digest(signedCommitBytes)
  const commitCid = CID.createV1(0x71, commitHash)

  await blockstore.put(commitCid, signedCommitBytes)
  newBlocks++

  return {
    commitCid,
    rev,
    rootCid,
    recordCount: records.size,
    totalSize,
    newBlocks,
    encryptedCount,
  }
}

/**
 * Load a commit from the blockstore
 */
export async function loadCommit(
  cid: CID,
  blockstore: BlockStore,
): Promise<Commit | null> {
  const { decode: cborDecode } = await import('@ipld/dag-cbor')

  const bytes = await blockstore.get(cid)
  if (!bytes) {
    return null
  }

  const decoded = cborDecode(bytes) as Record<string, unknown>

  return {
    did: decoded.did as string,
    version: decoded.version as number,
    data: CID.parse(decoded.data as string),
    rev: decoded.rev as string,
    prev: decoded.prev ? CID.parse(decoded.prev as string) : null,
    message: (decoded.message as string) ?? null,
    name: (decoded.name as string) ?? null,
    openclawVersion: (decoded.openclawVersion as string) ?? null,
    createdAt: decoded.createdAt as string,
    sig: decoded.sig as Uint8Array | null,
  }
}

/**
 * Load all records from a commit
 */
export async function loadRecords(
  commit: Commit,
  blockstore: BlockStore,
): Promise<SnapshotRecord[]> {
  const { decode: cborDecode } = await import('@ipld/dag-cbor')

  // Load tree node
  const treeBytes = await blockstore.get(commit.data)
  if (!treeBytes) {
    throw new Error(`Tree node not found: ${commit.data}`)
  }

  const tree = cborDecode(treeBytes) as {
    entries: Array<{ path: string; cid: string }>
  }

  const records: SnapshotRecord[] = []

  for (const entry of tree.entries) {
    const recordCid = CID.parse(entry.cid)
    const recordBytes = await blockstore.get(recordCid)

    if (!recordBytes) {
      throw new Error(`Record not found: ${entry.cid}`)
    }

    const record = cborDecode(recordBytes) as SnapshotRecord
    records.push(record)
  }

  return records
}

/**
 * Check if a file is likely text (for encoding metadata)
 */
function isTextFile(filePath: string): boolean {
  const textExtensions = [
    '.txt',
    '.md',
    '.json',
    '.yaml',
    '.yml',
    '.js',
    '.ts',
    '.jsx',
    '.tsx',
    '.css',
    '.html',
    '.xml',
    '.env',
    '.sh',
    '.bash',
    '.zsh',
    '.py',
    '.rb',
    '.go',
    '.rs',
    '.toml',
    '.ini',
    '.cfg',
    '.conf',
  ]

  const ext = filePath.toLowerCase().slice(filePath.lastIndexOf('.'))
  return textExtensions.includes(ext)
}
