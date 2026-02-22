import { Command } from 'commander'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { loadConfig } from '../../config/index.js'
import { FileBlockstore } from '../../storage/blockstore.js'
import { importCar, inspectCar } from '../../car/import.js'

export function importCommand(): Command {
  const cmd = new Command('import')
    .description('Import a CAR file')
    .argument('<file>', 'CAR file to import')
    .option('--verify', 'Verify commit signature')
    .option('--restore', 'Restore files after import')
    .option('--inspect', 'Only inspect the CAR file, don\'t import')
    .action(async (file, options, command) => {
      const globalOpts = command.parent?.opts() ?? {}

      // Check file exists
      try {
        await fs.access(file)
      } catch {
        console.error(`File not found: ${file}`)
        process.exit(1)
      }

      // Inspect only mode
      if (options.inspect) {
        console.log(`Inspecting ${file}...`)
        const info = await inspectCar(file)

        console.log('')
        console.log('CAR File Info:')
        console.log(`  Roots:  ${info.roots.map((r) => r.toString()).join(', ')}`)
        console.log(`  Blocks: ${info.blockCount}`)
        console.log(`  Size:   ${formatSize(info.totalSize)} (uncompressed)`)

        if (globalOpts.json) {
          console.log(
            JSON.stringify(
              {
                roots: info.roots.map((r) => r.toString()),
                blockCount: info.blockCount,
                totalSize: info.totalSize,
              },
              null,
              2,
            ),
          )
        }
        return
      }

      // Load config
      const config = await loadConfig()
      const blockstore = new FileBlockstore({ path: config.paths.blockStore })
      await blockstore.init()

      console.log(`Importing ${file}...`)

      // Import
      const result = await importCar(file, blockstore, {
        verify: options.verify,
        restore: options.restore,
        restoreOptions: options.restore
          ? {
              targets: {
                stateDir: config.paths.stateDir,
                workspaceDir: config.paths.workspace,
              },
            }
          : undefined,
        onProgress: (blocks) => {
          if (blocks % 10 === 0) {
            process.stdout.write(`\rImporting... ${blocks} blocks`)
          }
        },
      })

      console.log('')
      console.log('')
      console.log('Import complete:')
      console.log(`  Root:       ${result.rootCid}`)
      console.log(`  Blocks:     ${result.blockCount} total`)
      console.log(`  New:        ${result.newBlocks}`)
      console.log(`  Duplicates: ${result.duplicateBlocks}`)

      if (result.commit) {
        console.log('')
        console.log('Commit info:')
        console.log(`  DID:     ${result.commit.did}`)
        console.log(`  Rev:     ${result.commit.rev}`)
        console.log(`  Name:    ${result.commit.name ?? '-'}`)
        console.log(`  Created: ${new Date(result.commit.createdAt).toLocaleString()}`)

        // Save commit metadata for listing
        const commitMeta = {
          cid: result.rootCid.toString(),
          rev: result.commit.rev,
          name: result.commit.name ?? `imported-${Date.now()}`,
          message: result.commit.message,
          recordCount: 0, // TODO: count records
          totalSize: 0,
          createdAt: result.commit.createdAt,
          imported: true,
          importedAt: new Date().toISOString(),
        }

        await fs.mkdir(config.paths.commitsDir, { recursive: true })
        await fs.writeFile(
          path.join(config.paths.commitsDir, `${result.commit.rev}.json`),
          JSON.stringify(commitMeta, null, 2),
        )
        console.log(`  Saved as: ${result.commit.rev}`)
      }

      if (options.verify) {
        console.log('')
        if (result.verified) {
          console.log('Signature: VERIFIED')
        } else {
          console.log(`Signature: FAILED - ${result.verificationError}`)
        }
      }

      if (result.restoreResult) {
        console.log('')
        console.log('Restore:')
        console.log(`  Created: ${result.restoreResult.created} files`)
        console.log(`  Updated: ${result.restoreResult.updated} files`)
        console.log(`  Skipped: ${result.restoreResult.skipped} files`)
      }

      if (globalOpts.json) {
        console.log(
          JSON.stringify(
            {
              rootCid: result.rootCid.toString(),
              blockCount: result.blockCount,
              newBlocks: result.newBlocks,
              duplicateBlocks: result.duplicateBlocks,
              commit: result.commit
                ? {
                    did: result.commit.did,
                    rev: result.commit.rev,
                    name: result.commit.name,
                    createdAt: result.commit.createdAt,
                  }
                : null,
              verified: result.verified,
              verificationError: result.verificationError,
              restoreResult: result.restoreResult,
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
