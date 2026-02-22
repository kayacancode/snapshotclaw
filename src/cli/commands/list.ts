import { Command } from 'commander'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { loadConfig } from '../../config/index.js'

interface CommitMeta {
  cid: string
  rev: string
  name: string | null
  message: string | null
  recordCount: number
  totalSize: number
  createdAt: string
}

export function listCommand(): Command {
  const cmd = new Command('list')
    .alias('ls')
    .description('List all snapshots')
    .option('-n, --limit <n>', 'Limit number of results', '20')
    .action(async (options, command) => {
      const globalOpts = command.parent?.opts() ?? {}

      // Load config
      const config = await loadConfig()
      const commitsDir = config.paths.commitsDir

      // Read all commit metadata files
      let files: string[]
      try {
        files = await fs.readdir(commitsDir)
      } catch {
        console.log('No snapshots found. Run "snapshotclaw create" to create one.')
        return
      }

      const metaFiles = files.filter((f) => f.endsWith('.json'))

      if (metaFiles.length === 0) {
        console.log('No snapshots found. Run "snapshotclaw create" to create one.')
        return
      }

      // Load and parse all commit metadata
      const commits: CommitMeta[] = []
      for (const file of metaFiles) {
        try {
          const content = await fs.readFile(path.join(commitsDir, file), 'utf-8')
          commits.push(JSON.parse(content))
        } catch {
          // Skip invalid files
        }
      }

      // Sort by rev (which is timestamp-based, so lexicographic sort works)
      commits.sort((a, b) => b.rev.localeCompare(a.rev))

      // Apply limit
      const limit = parseInt(options.limit, 10)
      const limited = commits.slice(0, limit)

      if (globalOpts.json) {
        console.log(JSON.stringify(limited, null, 2))
        return
      }

      // Print header
      console.log('')
      console.log(
        'REV'.padEnd(16) +
          'NAME'.padEnd(20) +
          'DATE'.padEnd(22) +
          'SIZE'.padEnd(10) +
          'RECORDS',
      )
      console.log('-'.repeat(80))

      // Print commits
      for (const commit of limited) {
        const date = new Date(commit.createdAt).toLocaleString()
        const name = commit.name ?? '-'
        const size = formatSize(commit.totalSize)

        console.log(
          commit.rev.padEnd(16) +
            name.slice(0, 18).padEnd(20) +
            date.padEnd(22) +
            size.padEnd(10) +
            commit.recordCount.toString(),
        )
      }

      console.log('')
      console.log(`Showing ${limited.length} of ${commits.length} snapshots`)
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
