import type { CID } from 'multiformats/cid'

/**
 * Block storage interface compatible with @atproto/repo
 */
export interface BlockStore {
  /** Store a block by CID */
  put(cid: CID, bytes: Uint8Array): Promise<void>

  /** Retrieve a block by CID */
  get(cid: CID): Promise<Uint8Array | undefined>

  /** Check if a block exists */
  has(cid: CID): Promise<boolean>

  /** Delete a block */
  delete(cid: CID): Promise<void>

  /** Iterate all stored CIDs */
  cids(): AsyncIterable<CID>

  /** Get total block count */
  count(): Promise<number>
}

/**
 * Options for FileBlockstore
 */
export interface FileBlockstoreOptions {
  /** Base directory for block storage */
  path: string
  /** Number of characters to use for sharding (default: 4) */
  shardDepth?: number
}
