import { Command } from 'commander'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { CID } from 'multiformats/cid'
import { loadConfig } from '../../config/index.js'
import { FileBlockstore } from '../../storage/blockstore.js'
import { exportSnapshot } from '../../car/export.js'

export function exportCommand(): Command {
  const cmd = new Command('export')
    .description('Export snapshot as CAR file')
    .argument('<rev>', 'Snapshot revision or name to export')
    .option('-o, --out <path>', 'Output file path')
    .option('--diff <rev>', 'Export only blocks changed since this revision (diff export)')
    .action(async (rev, options, command) => {
      const globalOpts = command.parent?.opts() ?? {}

      // Load config
      const config = await loadConfig()
      const blockstore = new FileBlockstore({ path: config.paths.blockStore })

      // Find commit
      const commitCid = await findCommit(rev, config.paths.commitsDir)
      if (!commitCid) {
        console.error(`Snapshot not found: ${rev}`)
        process.exit(1)
      }

      // Determine output path
      const outPath = options.out ?? `snapshot-${rev}.car`

      // Find diff base if specified
      let diffBase: CID | undefined
      if (options.diff) {
        diffBase = await findCommit(options.diff, config.paths.commitsDir)
        if (!diffBase) {
          console.error(`Diff base snapshot not found: ${options.diff}`)
          process.exit(1)
        }
      }

      console.log(`Exporting snapshot ${rev}...`)
      if (diffBase) {
        console.log(`Diff export from ${options.diff}`)
      }

      // Export
      const result = await exportSnapshot(commitCid, blockstore, {
        outPath,
        diffBase,
        onProgress: (blocks) => {
          if (blocks % 10 === 0) {
            process.stdout.write(`\rExporting... ${blocks} blocks`)
          }
        },
      })

      console.log('')
      console.log('')
      console.log('Export complete:')
      console.log(`  File:   ${result.outPath}`)
      console.log(`  Size:   ${formatSize(result.bytesWritten)}`)
      console.log(`  Blocks: ${result.blockCount}`)
      console.log(`  Root:   ${result.rootCid}`)

      if (globalOpts.json) {
        console.log(
          JSON.stringify(
            {
              outPath: result.outPath,
              bytesWritten: result.bytesWritten,
              blockCount: result.blockCount,
              rootCid: result.rootCid.toString(),
            },
            null,
            2,
          ),
        )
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
