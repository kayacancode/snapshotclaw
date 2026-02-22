import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { BlockStore } from '../storage/types.js'
import type { Commit } from './snapshot.js'
import type { SnapshotRecord } from '../collections/types.js'
import { loadRecords } from './snapshot.js'
import { decrypt, deserializeEncrypted } from '../crypto/encryption.js'

/**
 * Options for restore operation
 */
export interface RestoreOptions {
  /** Target directories for each collection type */
  targets: {
    stateDir: string
    workspaceDir: string
  }
  /** Dry run - don't actually write files */
  dryRun?: boolean
  /** Skip encrypted/sensitive files */
  skipSecrets?: boolean
  /** Passphrase for decrypting sensitive files */
  passphrase?: string
  /** Callback for each file restored */
  onFile?: (path: string, action: 'create' | 'update' | 'skip' | 'decrypt') => void
}

/**
 * Result of restore operation
 */
export interface RestoreResult {
  created: string[]
  updated: string[]
  skipped: string[]
  errors: Array<{ path: string; error: string }>
}

/**
 * Restore files from a commit
 */
export async function restoreFromCommit(
  commit: Commit,
  blockstore: BlockStore,
  options: RestoreOptions,
): Promise<RestoreResult> {
  const records = await loadRecords(commit, blockstore)

  const created: string[] = []
  const updated: string[] = []
  const skipped: string[] = []
  const errors: Array<{ path: string; error: string }> = []

  for (const record of records) {
    // Parse collection from path
    const [collection, ...pathParts] = record.path.split('/')
    const relativePath = pathParts.join('/')

    // Handle encrypted files
    if (record.meta.encrypted) {
      if (options.skipSecrets) {
        skipped.push(record.path)
        options.onFile?.(record.path, 'skip')
        continue
      }

      if (!options.passphrase) {
        skipped.push(record.path)
        options.onFile?.(record.path, 'skip')
        continue
      }
    }

    // Determine target directory
    let targetDir: string
    if (collection === 'workspace' || collection === 'memory') {
      targetDir = options.targets.workspaceDir
    } else {
      targetDir = options.targets.stateDir
    }

    const targetPath = path.join(targetDir, relativePath)

    try {
      // Decrypt content if needed
      let content = record.content
      if (record.meta.encrypted && options.passphrase) {
        try {
          const encryptedData = deserializeEncrypted(record.content)
          content = await decrypt(encryptedData, options.passphrase)
          options.onFile?.(record.path, 'decrypt')
        } catch (err) {
          errors.push({
            path: record.path,
            error: `Decryption failed: ${(err as Error).message}`,
          })
          continue
        }
      }

      // Check if file exists
      let exists = false
      try {
        await fs.access(targetPath)
        exists = true
      } catch {
        // File doesn't exist
      }

      if (options.dryRun) {
        if (exists) {
          updated.push(record.path)
          options.onFile?.(record.path, 'update')
        } else {
          created.push(record.path)
          options.onFile?.(record.path, 'create')
        }
        continue
      }

      // Create directory if needed
      await fs.mkdir(path.dirname(targetPath), { recursive: true })

      // Write file
      await fs.writeFile(targetPath, content)

      // Set permissions if available
      if (record.meta.mode) {
        await fs.chmod(targetPath, record.meta.mode)
      }

      if (exists) {
        updated.push(record.path)
        options.onFile?.(record.path, 'update')
      } else {
        created.push(record.path)
        options.onFile?.(record.path, 'create')
      }
    } catch (err) {
      errors.push({
        path: record.path,
        error: (err as Error).message,
      })
    }
  }

  return { created, updated, skipped, errors }
}
