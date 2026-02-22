import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { CID } from 'multiformats/cid'
import type { BlockStore } from '../storage/types.js'
import { FileBlockstore } from '../storage/blockstore.js'
import { exportSnapshot } from '../car/export.js'
import { importCar } from '../car/import.js'

/**
 * Sync target information
 */
export interface SyncTarget {
  type: 'local' | 's3'
  path: string
}

/**
 * Sync result
 */
export interface SyncResult {
  direction: 'push' | 'pull'
  target: SyncTarget
  snapshotsPushed: string[]
  snapshotsPulled: string[]
  bytesTransferred: number
  errors: Array<{ snapshot: string; error: string }>
}

/**
 * Parse a sync target string
 */
export function parseSyncTarget(target: string): SyncTarget {
  if (target.startsWith('s3://')) {
    return { type: 's3', path: target }
  }
  // Treat as local path
  return { type: 'local', path: target }
}

/**
 * List snapshots available at a local sync target
 */
export async function listLocalSnapshots(targetPath: string): Promise<string[]> {
  const snapshotsDir = path.join(targetPath, 'snapshots')

  try {
    const files = await fs.readdir(snapshotsDir)
    return files
      .filter((f) => f.endsWith('.car'))
      .map((f) => f.replace('.car', ''))
  } catch {
    return []
  }
}

/**
 * List local commits (revs)
 */
export async function listLocalCommits(commitsDir: string): Promise<string[]> {
  try {
    const files = await fs.readdir(commitsDir)
    return files
      .filter((f) => f.endsWith('.json') && f !== 'latest')
      .map((f) => f.replace('.json', ''))
  } catch {
    return []
  }
}

/**
 * Push snapshots to a local directory
 */
export async function pushToLocal(
  blockstore: BlockStore,
  commitsDir: string,
  targetPath: string,
  options: {
    revs?: string[]
    onProgress?: (rev: string, status: 'start' | 'done' | 'skip' | 'error') => void
  } = {},
): Promise<SyncResult> {
  const result: SyncResult = {
    direction: 'push',
    target: { type: 'local', path: targetPath },
    snapshotsPushed: [],
    snapshotsPulled: [],
    bytesTransferred: 0,
    errors: [],
  }

  // Create target directory structure
  const snapshotsDir = path.join(targetPath, 'snapshots')
  await fs.mkdir(snapshotsDir, { recursive: true })

  // Get list of commits to push
  let revsToPush = options.revs
  if (!revsToPush) {
    revsToPush = await listLocalCommits(commitsDir)
  }

  // Get already synced snapshots
  const existingSnapshots = new Set(await listLocalSnapshots(targetPath))

  for (const rev of revsToPush) {
    // Skip if already exists at target
    if (existingSnapshots.has(rev)) {
      options.onProgress?.(rev, 'skip')
      continue
    }

    options.onProgress?.(rev, 'start')

    try {
      // Load commit CID from metadata
      const metaPath = path.join(commitsDir, `${rev}.json`)
      const metaContent = await fs.readFile(metaPath, 'utf-8')
      const meta = JSON.parse(metaContent)
      const commitCid = CID.parse(meta.cid)

      // Export to CAR
      const carPath = path.join(snapshotsDir, `${rev}.car`)
      const exportResult = await exportSnapshot(commitCid, blockstore, {
        outPath: carPath,
      })

      // Copy metadata
      await fs.copyFile(metaPath, path.join(snapshotsDir, `${rev}.json`))

      result.snapshotsPushed.push(rev)
      result.bytesTransferred += exportResult.bytesWritten
      options.onProgress?.(rev, 'done')
    } catch (err) {
      result.errors.push({ snapshot: rev, error: (err as Error).message })
      options.onProgress?.(rev, 'error')
    }
  }

  // Update sync manifest
  await updateSyncManifest(targetPath, result.snapshotsPushed)

  return result
}

/**
 * Pull snapshots from a local directory
 */
export async function pullFromLocal(
  blockstore: BlockStore,
  commitsDir: string,
  targetPath: string,
  options: {
    revs?: string[]
    onProgress?: (rev: string, status: 'start' | 'done' | 'skip' | 'error') => void
  } = {},
): Promise<SyncResult> {
  const result: SyncResult = {
    direction: 'pull',
    target: { type: 'local', path: targetPath },
    snapshotsPushed: [],
    snapshotsPulled: [],
    bytesTransferred: 0,
    errors: [],
  }

  const snapshotsDir = path.join(targetPath, 'snapshots')

  // Get list of snapshots at target
  let revsToPull = options.revs
  if (!revsToPull) {
    revsToPull = await listLocalSnapshots(targetPath)
  }

  // Get already existing local commits
  const existingCommits = new Set(await listLocalCommits(commitsDir))

  for (const rev of revsToPull) {
    // Skip if already exists locally
    if (existingCommits.has(rev)) {
      options.onProgress?.(rev, 'skip')
      continue
    }

    options.onProgress?.(rev, 'start')

    try {
      const carPath = path.join(snapshotsDir, `${rev}.car`)

      // Check if CAR exists
      try {
        await fs.access(carPath)
      } catch {
        result.errors.push({ snapshot: rev, error: 'CAR file not found' })
        options.onProgress?.(rev, 'error')
        continue
      }

      // Get file size
      const stats = await fs.stat(carPath)

      // Import CAR
      await importCar(carPath, blockstore, { verify: true })

      // Copy metadata if exists
      const metaPath = path.join(snapshotsDir, `${rev}.json`)
      try {
        await fs.copyFile(metaPath, path.join(commitsDir, `${rev}.json`))
      } catch {
        // Metadata might not exist, that's ok
      }

      result.snapshotsPulled.push(rev)
      result.bytesTransferred += stats.size
      options.onProgress?.(rev, 'done')
    } catch (err) {
      result.errors.push({ snapshot: rev, error: (err as Error).message })
      options.onProgress?.(rev, 'error')
    }
  }

  return result
}

/**
 * Update sync manifest at target
 */
async function updateSyncManifest(targetPath: string, newRevs: string[]): Promise<void> {
  const manifestPath = path.join(targetPath, 'manifest.json')

  let manifest: { revs: string[]; lastSync: string } = { revs: [], lastSync: '' }

  try {
    const content = await fs.readFile(manifestPath, 'utf-8')
    manifest = JSON.parse(content)
  } catch {
    // No existing manifest
  }

  // Add new revs
  const allRevs = new Set([...manifest.revs, ...newRevs])
  manifest.revs = Array.from(allRevs).sort()
  manifest.lastSync = new Date().toISOString()

  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
}

/**
 * Get sync status between local and target
 */
export async function getSyncStatus(
  commitsDir: string,
  targetPath: string,
): Promise<{
  local: string[]
  remote: string[]
  toPush: string[]
  toPull: string[]
}> {
  const local = await listLocalCommits(commitsDir)
  const remote = await listLocalSnapshots(targetPath)

  const localSet = new Set(local)
  const remoteSet = new Set(remote)

  const toPush = local.filter((r) => !remoteSet.has(r))
  const toPull = remote.filter((r) => !localSet.has(r))

  return { local, remote, toPush, toPull }
}
