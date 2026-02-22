import { CID } from 'multiformats/cid'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { BlockStore, FileBlockstoreOptions } from './types.js'

/**
 * In-memory blockstore for testing
 */
export class MemoryBlockstore implements BlockStore {
  private blocks = new Map<string, Uint8Array>()

  async put(cid: CID, bytes: Uint8Array): Promise<void> {
    this.blocks.set(cid.toString(), bytes)
  }

  async get(cid: CID): Promise<Uint8Array | undefined> {
    return this.blocks.get(cid.toString())
  }

  async has(cid: CID): Promise<boolean> {
    return this.blocks.has(cid.toString())
  }

  async delete(cid: CID): Promise<void> {
    this.blocks.delete(cid.toString())
  }

  async *cids(): AsyncIterable<CID> {
    for (const cidStr of this.blocks.keys()) {
      yield CID.parse(cidStr)
    }
  }

  async count(): Promise<number> {
    return this.blocks.size
  }

  /** Clear all blocks (for testing) */
  clear(): void {
    this.blocks.clear()
  }
}

/**
 * File-based blockstore with sharding
 *
 * Blocks are stored in a sharded directory structure:
 *   blocks/ba/fy/bafyabc123...
 *
 * This prevents directory bloat by distributing blocks across subdirectories.
 */
export class FileBlockstore implements BlockStore {
  private basePath: string
  private shardDepth: number

  constructor(options: FileBlockstoreOptions) {
    this.basePath = options.path
    this.shardDepth = options.shardDepth ?? 4
  }

  /**
   * Get the file path for a CID
   * Shards by first N characters of base32-encoded CID
   */
  private getPath(cid: CID): string {
    const cidStr = cid.toString() // base32lower by default
    const shards: string[] = []

    // Create shard directories from CID prefix
    // e.g., "bafyabc..." -> "ba/fy/bafyabc..."
    for (let i = 0; i < this.shardDepth && i * 2 < cidStr.length; i++) {
      shards.push(cidStr.slice(i * 2, i * 2 + 2))
    }

    return path.join(this.basePath, ...shards, cidStr)
  }

  async put(cid: CID, bytes: Uint8Array): Promise<void> {
    const filePath = this.getPath(cid)
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(filePath, bytes)
  }

  async get(cid: CID): Promise<Uint8Array | undefined> {
    const filePath = this.getPath(cid)
    try {
      return await fs.readFile(filePath)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return undefined
      }
      throw err
    }
  }

  async has(cid: CID): Promise<boolean> {
    const filePath = this.getPath(cid)
    try {
      await fs.access(filePath)
      return true
    } catch {
      return false
    }
  }

  async delete(cid: CID): Promise<void> {
    const filePath = this.getPath(cid)
    try {
      await fs.unlink(filePath)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err
      }
    }
  }

  async *cids(): AsyncIterable<CID> {
    yield* this.walkDir(this.basePath)
  }

  private async *walkDir(dir: string): AsyncIterable<CID> {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true })

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name)

        if (entry.isDirectory()) {
          yield* this.walkDir(fullPath)
        } else if (entry.isFile()) {
          // File name is the CID
          try {
            yield CID.parse(entry.name)
          } catch {
            // Skip non-CID files
          }
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err
      }
    }
  }

  async count(): Promise<number> {
    let count = 0
    for await (const _ of this.cids()) {
      count++
    }
    return count
  }

  /** Initialize the blockstore directory */
  async init(): Promise<void> {
    await fs.mkdir(this.basePath, { recursive: true })
  }
}
