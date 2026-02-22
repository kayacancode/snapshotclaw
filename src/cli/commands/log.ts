import { Command } from 'commander'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { CID } from 'multiformats/cid'
import { loadConfig } from '../../config/index.js'
import { FileBlockstore } from '../../storage/blockstore.js'
import { loadCommit, loadRecords } from '../../repo/snapshot.js'

export function logCommand(): Command {
  const cmd = new Command('log')
    .description('Show commit history')
    .option('-n, --limit <n>', 'Maximum number of commits to show', '10')
    .option('--from <rev>', 'Start from this revision')
    .action(async (options, command) => {
      const globalOpts = command.parent?.opts() ?? {}

      // Load config
      const config = await loadConfig()
      const blockstore = new FileBlockstore({ path: config.paths.blockStore })

      const limit = parseInt(options.limit, 10)

      // Find starting commit
      let startCid: CID | null = null

      if (options.from) {
        startCid = await findCommit(options.from, config.paths.commitsDir)
        if (!startCid) {
          console.error(`Commit not found: ${options.from}`)
          process.exit(1)
        }
      } else {
        // Start from latest
        const latestPath = path.join(config.paths.commitsDir, 'latest')
        try {
          const latestCidStr = await fs.readFile(latestPath, 'utf-8')
          startCid = CID.parse(latestCidStr.trim())
        } catch {
          console.log('No commits found.')
          return
        }
      }

      // Walk commit chain
      const commits: Array<{
        cid: CID
        rev: string
        name: string | null
        message: string | null
        createdAt: string
        recordCount: number
        encryptedCount: number
      }> = []

      let currentCid: CID | null = startCid

      while (currentCid && commits.length < limit) {
        const commit = await loadCommit(currentCid, blockstore)
        if (!commit) {
          break
        }

        // Count records
        let recordCount = 0
        let encryptedCount = 0
        try {
          const records = await loadRecords(commit, blockstore)
          recordCount = records.length
          encryptedCount = records.filter((r) => r.meta.encrypted).length
        } catch {
          // Can't load records
        }

        commits.push({
          cid: currentCid,
          rev: commit.rev,
          name: commit.name,
          message: commit.message,
          createdAt: commit.createdAt,
          recordCount,
          encryptedCount,
        })

        currentCid = commit.prev
      }

      if (globalOpts.json) {
        console.log(
          JSON.stringify(
            commits.map((c) => ({
              ...c,
              cid: c.cid.toString(),
            })),
            null,
            2,
          ),
        )
        return
      }

      console.log('')

      for (const commit of commits) {
        const date = new Date(commit.createdAt)
        const dateStr = date.toLocaleString()

        console.log(`commit ${commit.cid}`)
        console.log(`Rev:     ${commit.rev}`)
        if (commit.name) {
          console.log(`Name:    ${commit.name}`)
        }
        console.log(`Date:    ${dateStr}`)
        console.log(`Records: ${commit.recordCount}${commit.encryptedCount > 0 ? ` (${commit.encryptedCount} encrypted)` : ''}`)

        if (commit.message) {
          console.log('')
          console.log(`    ${commit.message}`)
        }

        console.log('')
      }

      if (currentCid) {
        console.log(`... and more (use --limit to see more)`)
      }
    })

  return cmd
}

async function findCommit(revOrName: string, commitsDir: string): Promise<CID | null> {
  try {
    return CID.parse(revOrName)
  } catch {
    // Not a CID
  }

  const revPath = path.join(commitsDir, `${revOrName}.json`)
  try {
    const content = await fs.readFile(revPath, 'utf-8')
    const meta = JSON.parse(content)
    return CID.parse(meta.cid)
  } catch {
    // Not found
  }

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
