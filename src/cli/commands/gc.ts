import { Command } from 'commander'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { CID } from 'multiformats/cid'
import { loadConfig } from '../../config/index.js'
import { FileBlockstore } from '../../storage/blockstore.js'
import { loadCommit } from '../../repo/snapshot.js'

/**
 * Collect all CIDs reachable from a commit
 */
async function collectReachableCids(
  commitCid: CID,
  blockstore: FileBlockstore,
): Promise<Set<string>> {
  const { decode: cborDecode } = await import('@ipld/dag-cbor')

  const visited = new Set<string>()
  const queue: CID[] = [commitCid]

  while (queue.length > 0) {
    const cid = queue.shift()!
    const cidStr = cid.toString()

    if (visited.has(cidStr)) {
      continue
    }
    visited.add(cidStr)

    const bytes = await blockstore.get(cid)
    if (!bytes) {
      continue
    }

    try {
      const decoded = cborDecode(bytes)
      const linkedCids = findCidLinks(decoded)
      for (const linkedCid of linkedCids) {
        if (!visited.has(linkedCid.toString())) {
          queue.push(linkedCid)
        }
      }
    } catch {
      // Not CBOR or can't decode
    }
  }

  return visited
}

/**
 * Find all CID links in a decoded CBOR object
 */
function findCidLinks(obj: unknown): CID[] {
  const cids: CID[] = []

  if (obj === null || obj === undefined) {
    return cids
  }

  if (obj instanceof CID) {
    cids.push(obj)
    return cids
  }

  if (typeof obj === 'object' && 'asCID' in (obj as object)) {
    const asCid = (obj as { asCID: unknown }).asCID
    if (asCid instanceof CID) {
      cids.push(asCid)
      return cids
    }
  }

  if (typeof obj === 'string') {
    try {
      if (obj.startsWith('bafy') || obj.startsWith('bafk') || obj.startsWith('bafz')) {
        cids.push(CID.parse(obj))
      }
    } catch {
      // Not a valid CID
    }
    return cids
  }

  if (Array.isArray(obj)) {
    for (const item of obj) {
      cids.push(...findCidLinks(item))
    }
    return cids
  }

  if (typeof obj === 'object') {
    for (const value of Object.values(obj)) {
      cids.push(...findCidLinks(value))
    }
  }

  return cids
}

export function gcCommand(): Command {
  const cmd = new Command('gc')
    .description('Garbage collect unreferenced blocks')
    .option('--dry-run', 'Show what would be deleted without deleting')
    .option('--keep <n>', 'Number of most recent snapshots to keep', '50')
    .action(async (options, command) => {
      const globalOpts = command.parent?.opts() ?? {}

      // Load config
      const config = await loadConfig()
      const blockstore = new FileBlockstore({ path: config.paths.blockStore })

      const keepCount = parseInt(options.keep, 10)

      console.log('')
      console.log('Garbage Collection')
      console.log('==================')
      console.log('')

      // Get all commits sorted by rev (newest first)
      const commitsDir = config.paths.commitsDir
      let commitFiles: string[]
      try {
        commitFiles = await fs.readdir(commitsDir)
      } catch {
        console.log('No commits found.')
        return
      }

      const commitMetas = commitFiles
        .filter((f) => f.endsWith('.json') && f !== 'latest')
        .map((f) => f.replace('.json', ''))
        .sort()
        .reverse()

      console.log(`Found ${commitMetas.length} commits`)

      // Determine which commits to keep
      const commitsToKeep = commitMetas.slice(0, keepCount)
      const commitsToRemove = commitMetas.slice(keepCount)

      console.log(`Keeping ${commitsToKeep.length} most recent commits`)

      if (commitsToRemove.length > 0) {
        console.log(`Pruning ${commitsToRemove.length} old commits`)
      }

      // Collect all reachable CIDs from kept commits
      console.log('')
      console.log('Scanning reachable blocks...')

      const reachableCids = new Set<string>()

      for (const rev of commitsToKeep) {
        try {
          const metaPath = path.join(commitsDir, `${rev}.json`)
          const metaContent = await fs.readFile(metaPath, 'utf-8')
          const meta = JSON.parse(metaContent)
          const commitCid = CID.parse(meta.cid)

          const commitReachable = await collectReachableCids(commitCid, blockstore)
          for (const cid of commitReachable) {
            reachableCids.add(cid)
          }
        } catch (err) {
          console.log(`  Warning: Could not scan ${rev}: ${(err as Error).message}`)
        }
      }

      console.log(`Found ${reachableCids.size} reachable blocks`)

      // Get all blocks in blockstore
      console.log('Scanning all blocks...')
      const allCids: CID[] = []
      for await (const cid of blockstore.cids()) {
        allCids.push(cid)
      }

      console.log(`Found ${allCids.length} total blocks`)

      // Find unreachable blocks
      const unreachableCids = allCids.filter((cid) => !reachableCids.has(cid.toString()))

      console.log(`Found ${unreachableCids.length} unreachable blocks`)
      console.log('')

      if (unreachableCids.length === 0 && commitsToRemove.length === 0) {
        console.log('Nothing to garbage collect.')
        return
      }

      // Calculate size of blocks to delete
      let bytesToDelete = 0
      for (const cid of unreachableCids) {
        const bytes = await blockstore.get(cid)
        if (bytes) {
          bytesToDelete += bytes.length
        }
      }

      console.log(`Space to reclaim: ${formatSize(bytesToDelete)}`)
      console.log('')

      if (options.dryRun) {
        console.log('DRY RUN - No changes made')
        console.log('')
        console.log('Would delete:')
        console.log(`  ${unreachableCids.length} blocks`)
        console.log(`  ${commitsToRemove.length} commit metadata files`)
        return
      }

      // Delete unreachable blocks
      console.log('Deleting unreachable blocks...')
      let deletedBlocks = 0
      for (const cid of unreachableCids) {
        try {
          await blockstore.delete(cid)
          deletedBlocks++
        } catch (err) {
          console.log(`  Warning: Could not delete ${cid}: ${(err as Error).message}`)
        }
      }

      // Delete old commit metadata
      let deletedMeta = 0
      for (const rev of commitsToRemove) {
        try {
          await fs.unlink(path.join(commitsDir, `${rev}.json`))
          deletedMeta++
        } catch {
          // Ignore
        }
      }

      console.log('')
      console.log('Garbage collection complete:')
      console.log(`  Deleted ${deletedBlocks} blocks`)
      console.log(`  Deleted ${deletedMeta} commit metadata files`)
      console.log(`  Reclaimed ${formatSize(bytesToDelete)}`)

      if (globalOpts.json) {
        console.log(
          JSON.stringify(
            {
              deletedBlocks,
              deletedMeta,
              bytesReclaimed: bytesToDelete,
            },
            null,
            2,
          ),
        )
      }
    })

  return cmd
}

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
