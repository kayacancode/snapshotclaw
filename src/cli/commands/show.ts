import { Command } from 'commander'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { CID } from 'multiformats/cid'
import { loadConfig } from '../../config/index.js'
import { FileBlockstore } from '../../storage/blockstore.js'
import { loadCommit, loadRecords } from '../../repo/snapshot.js'

export function showCommand(): Command {
  const cmd = new Command('show')
    .description('Show snapshot details + manifest')
    .argument('<rev>', 'Snapshot revision or name')
    .option('--records', 'Show all record paths')
    .action(async (rev, options, command) => {
      const globalOpts = command.parent?.opts() ?? {}

      // Load config
      const config = await loadConfig()
      const blockstore = new FileBlockstore({ path: config.paths.blockStore })

      // Find commit by rev or name
      const commitCid = await findCommit(rev, config.paths.commitsDir)
      if (!commitCid) {
        console.error(`Snapshot not found: ${rev}`)
        process.exit(1)
      }

      // Load commit
      const commit = await loadCommit(commitCid, blockstore)
      if (!commit) {
        console.error(`Failed to load commit: ${commitCid}`)
        process.exit(1)
      }

      if (globalOpts.json) {
        const records = await loadRecords(commit, blockstore)
        console.log(
          JSON.stringify(
            {
              commit: {
                cid: commitCid.toString(),
                did: commit.did,
                rev: commit.rev,
                name: commit.name,
                message: commit.message,
                createdAt: commit.createdAt,
                prev: commit.prev?.toString() ?? null,
                data: commit.data.toString(),
              },
              records: records.map((r) => ({
                path: r.path,
                size: r.meta.size,
                mtime: r.meta.mtime,
                encrypted: r.meta.encrypted,
              })),
            },
            null,
            2,
          ),
        )
        return
      }

      // Print commit details
      console.log('')
      console.log('Snapshot Details')
      console.log('================')
      console.log('')
      console.log(`CID:       ${commitCid}`)
      console.log(`DID:       ${commit.did}`)
      console.log(`Rev:       ${commit.rev}`)
      console.log(`Name:      ${commit.name ?? '-'}`)
      console.log(`Message:   ${commit.message ?? '-'}`)
      console.log(`Created:   ${new Date(commit.createdAt).toLocaleString()}`)
      console.log(`Prev:      ${commit.prev?.toString() ?? 'none'}`)
      console.log(`Tree Root: ${commit.data}`)
      console.log('')

      // Load and display records
      const records = await loadRecords(commit, blockstore)

      console.log(`Records: ${records.length}`)
      console.log('')

      if (options.records || globalOpts.verbose) {
        // Group by collection
        const byCollection = new Map<string, typeof records>()
        for (const record of records) {
          const collection = record.path.split('/')[0]
          if (!byCollection.has(collection)) {
            byCollection.set(collection, [])
          }
          byCollection.get(collection)!.push(record)
        }

        for (const [collection, collectionRecords] of byCollection) {
          console.log(`${collection}/ (${collectionRecords.length} files)`)
          for (const record of collectionRecords.slice(0, 10)) {
            const size = formatSize(record.meta.size)
            const encrypted = record.meta.encrypted ? ' [encrypted]' : ''
            console.log(`  ${record.path.slice(collection.length + 1)} (${size})${encrypted}`)
          }
          if (collectionRecords.length > 10) {
            console.log(`  ... and ${collectionRecords.length - 10} more`)
          }
          console.log('')
        }
      } else {
        // Just show collection summary
        const byCollection = new Map<string, number>()
        for (const record of records) {
          const collection = record.path.split('/')[0]
          byCollection.set(collection, (byCollection.get(collection) ?? 0) + 1)
        }

        for (const [collection, count] of byCollection) {
          console.log(`  ${collection}: ${count} files`)
        }
        console.log('')
        console.log('Use --records to see all file paths')
      }
    })

  return cmd
}

async function findCommit(revOrName: string, commitsDir: string): Promise<CID | null> {
  // Check if it's a CID
  try {
    return CID.parse(revOrName)
  } catch {
    // Not a CID, try as rev or name
  }

  // Try to find by rev
  const revPath = path.join(commitsDir, `${revOrName}.json`)
  try {
    const content = await fs.readFile(revPath, 'utf-8')
    const meta = JSON.parse(content)
    return CID.parse(meta.cid)
  } catch {
    // Not found by rev
  }

  // Try to find by name
  try {
    const files = await fs.readdir(commitsDir)
    for (const file of files) {
      if (!file.endsWith('.json')) continue
      const content = await fs.readFile(path.join(commitsDir, file), 'utf-8')
      const meta = JSON.parse(content)
      if (meta.name === revOrName) {
        return CID.parse(meta.cid)
      }
    }
  } catch {
    // Directory doesn't exist
  }

  return null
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
