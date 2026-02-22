import { CID } from 'multiformats/cid'
import { CarReader } from '@ipld/car'
import * as fs from 'node:fs'
import type { BlockStore } from '../storage/types.js'
import type { Commit } from '../repo/snapshot.js'
import { loadCommit, loadRecords } from '../repo/snapshot.js'
import { restoreFromCommit, type RestoreOptions } from '../repo/restore.js'

/**
 * Options for CAR import
 */
export interface ImportOptions {
  /** Verify commit signature */
  verify?: boolean
  /** Restore files after import */
  restore?: boolean
  /** Restore options (if restore is true) */
  restoreOptions?: Omit<RestoreOptions, 'dryRun'>
  /** Callback for progress updates */
  onProgress?: (blocksImported: number) => void
}

/**
 * Result of CAR import
 */
export interface ImportResult {
  /** Root CID from CAR file */
  rootCid: CID
  /** Number of blocks imported */
  blockCount: number
  /** Number of new blocks (not already in blockstore) */
  newBlocks: number
  /** Number of duplicate blocks (already existed) */
  duplicateBlocks: number
  /** Commit details (if root is a valid commit) */
  commit?: Commit
  /** Restore result (if restore was requested) */
  restoreResult?: {
    created: number
    updated: number
    skipped: number
  }
  /** Verification status */
  verified?: boolean
  /** Verification error (if verification failed) */
  verificationError?: string
}

/**
 * Import a CAR file into the blockstore
 */
export async function importCar(
  carPath: string,
  blockstore: BlockStore,
  options: ImportOptions = {},
): Promise<ImportResult> {
  // Read CAR file
  const carBytes = fs.readFileSync(carPath)
  const reader = await CarReader.fromBytes(carBytes)

  // Get root CIDs
  const roots = await reader.getRoots()
  if (roots.length === 0) {
    throw new Error('CAR file has no roots')
  }

  const rootCid = roots[0]

  // Import all blocks
  let blockCount = 0
  let newBlocks = 0
  let duplicateBlocks = 0

  for await (const block of reader.blocks()) {
    blockCount++

    // Check if block already exists
    if (await blockstore.has(block.cid)) {
      duplicateBlocks++
    } else {
      await blockstore.put(block.cid, block.bytes)
      newBlocks++
    }

    options.onProgress?.(blockCount)
  }

  const result: ImportResult = {
    rootCid,
    blockCount,
    newBlocks,
    duplicateBlocks,
  }

  // Try to load as commit
  const commit = await loadCommit(rootCid, blockstore)
  if (commit) {
    result.commit = commit

    // Verify signature if requested
    if (options.verify) {
      try {
        const verified = await verifyCommitSignature(commit, blockstore)
        result.verified = verified
        if (!verified) {
          result.verificationError = 'Signature verification failed'
        }
      } catch (err) {
        result.verified = false
        result.verificationError = (err as Error).message
      }
    }

    // Restore if requested
    if (options.restore && options.restoreOptions) {
      const restoreResult = await restoreFromCommit(commit, blockstore, {
        ...options.restoreOptions,
        dryRun: false,
      })

      result.restoreResult = {
        created: restoreResult.created.length,
        updated: restoreResult.updated.length,
        skipped: restoreResult.skipped.length,
      }
    }
  }

  return result
}

/**
 * Verify a commit's signature
 */
async function verifyCommitSignature(
  commit: Commit,
  blockstore: BlockStore,
): Promise<boolean> {
  if (!commit.sig) {
    throw new Error('Commit has no signature')
  }

  const { verifySignature } = await import('@atproto/crypto')
  const { encode: cborEncode } = await import('@ipld/dag-cbor')

  // Reconstruct unsigned commit
  const unsignedCommit = {
    did: commit.did,
    version: commit.version,
    data: commit.data.toString(),
    rev: commit.rev,
    prev: commit.prev?.toString() ?? null,
    message: commit.message,
    name: commit.name,
    openclawVersion: commit.openclawVersion,
    createdAt: commit.createdAt,
  }

  const commitBytes = cborEncode(unsignedCommit)

  // Extract public key from DID
  // For did:key, the key is encoded in the DID itself
  const did = commit.did
  if (!did.startsWith('did:key:')) {
    throw new Error(`Unsupported DID method: ${did}`)
  }

  try {
    const verified = await verifySignature(did, commitBytes, commit.sig)
    return verified
  } catch (err) {
    throw new Error(`Verification failed: ${(err as Error).message}`)
  }
}

/**
 * Get info about a CAR file without importing it
 */
export async function inspectCar(carPath: string): Promise<{
  roots: CID[]
  blockCount: number
  totalSize: number
}> {
  const carBytes = fs.readFileSync(carPath)
  const reader = await CarReader.fromBytes(carBytes)

  const roots = await reader.getRoots()
  let blockCount = 0
  let totalSize = 0

  for await (const block of reader.blocks()) {
    blockCount++
    totalSize += block.bytes.length
  }

  return { roots, blockCount, totalSize }
}
