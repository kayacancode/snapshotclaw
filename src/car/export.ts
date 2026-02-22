import { CID } from 'multiformats/cid'
import { CarWriter } from '@ipld/car'
import * as fs from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import type { BlockStore } from '../storage/types.js'
import type { Commit } from '../repo/snapshot.js'
import { loadCommit } from '../repo/snapshot.js'

/**
 * Options for CAR export
 */
export interface ExportOptions {
  /** Output file path */
  outPath: string
  /** Base commit for diff export (only export blocks not in this commit) */
  diffBase?: CID
  /** Callback for progress updates */
  onProgress?: (blocksWritten: number) => void
}

/**
 * Result of CAR export
 */
export interface ExportResult {
  /** Output file path */
  outPath: string
  /** Number of blocks exported */
  blockCount: number
  /** Total bytes written */
  bytesWritten: number
  /** Root CID (commit) */
  rootCid: CID
}

/**
 * Export a snapshot as a CAR file
 */
export async function exportSnapshot(
  commitCid: CID,
  blockstore: BlockStore,
  options: ExportOptions,
): Promise<ExportResult> {
  // Load the commit
  const commit = await loadCommit(commitCid, blockstore)
  if (!commit) {
    throw new Error(`Commit not found: ${commitCid}`)
  }

  // Collect all CIDs to export
  const cidsToExport = await collectReachableCids(commitCid, blockstore)

  // If diff export, filter out CIDs that exist in the base
  let exportCids = cidsToExport
  if (options.diffBase) {
    const baseCids = await collectReachableCids(options.diffBase, blockstore)
    const baseSet = new Set(baseCids.map((c) => c.toString()))
    exportCids = cidsToExport.filter((c) => !baseSet.has(c.toString()))
  }

  // Create CAR writer with commit as root
  const { writer, out } = CarWriter.create([commitCid])

  // Create output stream and pipe
  const outStream = fs.createWriteStream(options.outPath)

  // Convert async iterable to readable stream and pipe to file
  const pipePromise = (async () => {
    for await (const chunk of out) {
      await new Promise<void>((resolve, reject) => {
        outStream.write(chunk, (err) => (err ? reject(err) : resolve()))
      })
    }
    outStream.end()
    await new Promise<void>((resolve) => outStream.on('finish', resolve))
  })()

  // Write blocks
  let blockCount = 0
  for (const cid of exportCids) {
    const bytes = await blockstore.get(cid)
    if (bytes) {
      await writer.put({ cid, bytes })
      blockCount++
      options.onProgress?.(blockCount)
    }
  }

  await writer.close()
  await pipePromise

  // Get file size
  const stats = fs.statSync(options.outPath)

  return {
    outPath: options.outPath,
    blockCount,
    bytesWritten: stats.size,
    rootCid: commitCid,
  }
}

/**
 * Collect all CIDs reachable from a root CID
 */
async function collectReachableCids(
  rootCid: CID,
  blockstore: BlockStore,
): Promise<CID[]> {
  const { decode: cborDecode } = await import('@ipld/dag-cbor')

  const visited = new Set<string>()
  const cids: CID[] = []
  const queue: CID[] = [rootCid]

  while (queue.length > 0) {
    const cid = queue.shift()!
    const cidStr = cid.toString()

    if (visited.has(cidStr)) {
      continue
    }
    visited.add(cidStr)
    cids.push(cid)

    // Load block and find CID links
    const bytes = await blockstore.get(cid)
    if (!bytes) {
      continue
    }

    // Decode and find CID references
    try {
      const decoded = cborDecode(bytes)
      const linkedCids = findCidLinks(decoded)
      for (const linkedCid of linkedCids) {
        if (!visited.has(linkedCid.toString())) {
          queue.push(linkedCid)
        }
      }
    } catch {
      // Not CBOR or can't decode, skip
    }
  }

  return cids
}

/**
 * Find all CID links in a decoded CBOR object
 */
function findCidLinks(obj: unknown): CID[] {
  const cids: CID[] = []

  if (obj === null || obj === undefined) {
    return cids
  }

  // Check if it's a CID
  if (obj instanceof CID) {
    cids.push(obj)
    return cids
  }

  // Check if it's a CID-like object (from CBOR decoding)
  if (typeof obj === 'object' && 'asCID' in (obj as object)) {
    const asCid = (obj as { asCID: unknown }).asCID
    if (asCid instanceof CID) {
      cids.push(asCid)
      return cids
    }
  }

  // Check if it's a string that looks like a CID
  if (typeof obj === 'string') {
    try {
      if (obj.startsWith('bafy') || obj.startsWith('bafk') || obj.startsWith('bafz')) {
        cids.push(CID.parse(obj))
      }
    } catch {
      // Not a valid CID string
    }
    return cids
  }

  // Recurse into arrays
  if (Array.isArray(obj)) {
    for (const item of obj) {
      cids.push(...findCidLinks(item))
    }
    return cids
  }

  // Recurse into objects
  if (typeof obj === 'object') {
    for (const value of Object.values(obj)) {
      cids.push(...findCidLinks(value))
    }
  }

  return cids
}
