import type { CID } from 'multiformats/cid'
import type { BlockStore } from '../storage/types.js'
import type { Commit } from './snapshot.js'
import { loadRecords } from './snapshot.js'

/**
 * Diff entry types
 */
export type DiffType = 'added' | 'removed' | 'modified' | 'unchanged'

/**
 * A single diff entry
 */
export interface DiffEntry {
  path: string
  type: DiffType
  oldSize?: number
  newSize?: number
  oldChecksum?: string
  newChecksum?: string
}

/**
 * Result of diffing two commits
 */
export interface DiffResult {
  entries: DiffEntry[]
  added: number
  removed: number
  modified: number
  unchanged: number
  addedSize: number
  removedSize: number
}

/**
 * Compare two commits and return the differences
 */
export async function diffCommits(
  commitA: Commit,
  commitB: Commit,
  blockstore: BlockStore,
): Promise<DiffResult> {
  // Load records from both commits
  const recordsA = await loadRecords(commitA, blockstore)
  const recordsB = await loadRecords(commitB, blockstore)

  // Build maps for quick lookup
  const mapA = new Map(recordsA.map((r) => [r.path, r]))
  const mapB = new Map(recordsB.map((r) => [r.path, r]))

  const entries: DiffEntry[] = []
  let added = 0
  let removed = 0
  let modified = 0
  let unchanged = 0
  let addedSize = 0
  let removedSize = 0

  // Find added and modified
  for (const [path, recordB] of mapB) {
    const recordA = mapA.get(path)

    if (!recordA) {
      // Added in B
      entries.push({
        path,
        type: 'added',
        newSize: recordB.meta.size,
        newChecksum: recordB.meta.checksum,
      })
      added++
      addedSize += recordB.meta.size
    } else if (recordA.meta.checksum !== recordB.meta.checksum) {
      // Modified
      entries.push({
        path,
        type: 'modified',
        oldSize: recordA.meta.size,
        newSize: recordB.meta.size,
        oldChecksum: recordA.meta.checksum,
        newChecksum: recordB.meta.checksum,
      })
      modified++
    } else {
      // Unchanged
      entries.push({
        path,
        type: 'unchanged',
        oldSize: recordA.meta.size,
        newSize: recordB.meta.size,
      })
      unchanged++
    }
  }

  // Find removed (in A but not in B)
  for (const [path, recordA] of mapA) {
    if (!mapB.has(path)) {
      entries.push({
        path,
        type: 'removed',
        oldSize: recordA.meta.size,
        oldChecksum: recordA.meta.checksum,
      })
      removed++
      removedSize += recordA.meta.size
    }
  }

  // Sort entries by path
  entries.sort((a, b) => a.path.localeCompare(b.path))

  return {
    entries,
    added,
    removed,
    modified,
    unchanged,
    addedSize,
    removedSize,
  }
}

/**
 * Format a diff entry for display
 */
export function formatDiffEntry(entry: DiffEntry): string {
  const prefix = {
    added: '+',
    removed: '-',
    modified: '~',
    unchanged: ' ',
  }[entry.type]

  const sizeStr = formatSize(entry.newSize ?? entry.oldSize ?? 0)

  if (entry.type === 'modified') {
    const oldSizeStr = formatSize(entry.oldSize ?? 0)
    const newSizeStr = formatSize(entry.newSize ?? 0)
    return `${prefix} ${entry.path}  (${oldSizeStr} → ${newSizeStr})`
  }

  return `${prefix} ${entry.path}  (${sizeStr})`
}

/**
 * Format bytes as human-readable size
 */
function formatSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let size = bytes
  let unit = 0

  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit++
  }

  return `${size.toFixed(unit > 0 ? 1 : 0)} ${units[unit]}`
}
