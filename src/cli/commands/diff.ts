import { Command } from 'commander'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { CID } from 'multiformats/cid'
import { loadConfig } from '../../config/index.js'
import { FileBlockstore } from '../../storage/blockstore.js'
import { loadCommit } from '../../repo/snapshot.js'
import { diffCommits, formatDiffEntry } from '../../repo/diff.js'

export function diffCommand(): Command {
  const cmd = new Command('diff')
    .description('Compare two snapshots')
    .argument('<rev-a>', 'First snapshot revision')
    .argument('[rev-b]', 'Second snapshot revision (default: latest)')
    .option('--show-unchanged', 'Show unchanged files')
    .action(async (revA, revB, options, command) => {
      const globalOpts = command.parent?.opts() ?? {}

      // Load config
      const config = await loadConfig()
      const blockstore = new FileBlockstore({ path: config.paths.blockStore })

      // Find commits
      const cidA = await findCommit(revA, config.paths.commitsDir)
      if (!cidA) {
        console.error(`Snapshot not found: ${revA}`)
        process.exit(1)
      }

      let cidB: CID
      if (revB) {
        const found = await findCommit(revB, config.paths.commitsDir)
        if (!found) {
          console.error(`Snapshot not found: ${revB}`)
          process.exit(1)
        }
        cidB = found
      } else {
        // Use latest
        const latestPath = path.join(config.paths.commitsDir, 'latest')
        try {
          const latestCid = await fs.readFile(latestPath, 'utf-8')
          cidB = CID.parse(latestCid.trim())
        } catch {
          console.error('No latest snapshot found')
          process.exit(1)
        }
      }

      // Load commits
      const commitA = await loadCommit(cidA, blockstore)
      const commitB = await loadCommit(cidB, blockstore)

      if (!commitA || !commitB) {
        console.error('Failed to load commits')
        process.exit(1)
      }

      // Compute diff
      const result = await diffCommits(commitA, commitB, blockstore)

      if (globalOpts.json) {
        console.log(JSON.stringify(result, null, 2))
        return
      }

      console.log('')
      console.log(`Comparing ${commitA.rev} → ${commitB.rev}`)
      console.log('')

      // Show changes
      for (const entry of result.entries) {
        if (entry.type === 'unchanged' && !options.showUnchanged) {
          continue
        }
        console.log(formatDiffEntry(entry))
      }

      console.log('')
      console.log(
        `${result.modified} modified, ${result.added} added, ${result.removed} removed, ${result.unchanged} unchanged`,
      )

      if (result.addedSize > 0) {
        console.log(`Added: +${formatSize(result.addedSize)}`)
      }
      if (result.removedSize > 0) {
        console.log(`Removed: -${formatSize(result.removedSize)}`)
      }
    })

  return cmd
}

async function findCommit(revOrName: string, commitsDir: string): Promise<CID | null> {
  // Check if it's a CID
  try {
    return CID.parse(revOrName)
  } catch {
    // Not a CID
  }

  // Try by rev
  const revPath = path.join(commitsDir, `${revOrName}.json`)
  try {
    const content = await fs.readFile(revPath, 'utf-8')
    const meta = JSON.parse(content)
    return CID.parse(meta.cid)
  } catch {
    // Not found
  }

  // Try by name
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
    // Error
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
