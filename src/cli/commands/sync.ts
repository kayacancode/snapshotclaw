import { Command } from 'commander'
import { loadConfig } from '../../config/index.js'
import { FileBlockstore } from '../../storage/blockstore.js'
import {
  parseSyncTarget,
  pushToLocal,
  pullFromLocal,
  getSyncStatus,
} from '../../sync/local.js'

export function syncCommand(): Command {
  const cmd = new Command('sync')
    .description('Sync snapshots with remote storage')
    .argument('<target>', 'Sync target (local path or s3://bucket/path)')
    .option('--push', 'Push local snapshots to target')
    .option('--pull', 'Pull snapshots from target')
    .option('--status', 'Show sync status without transferring')
    .option('--rev <revs...>', 'Specific revisions to sync')
    .action(async (target, options, command) => {
      const globalOpts = command.parent?.opts() ?? {}

      // Load config
      const config = await loadConfig()
      const blockstore = new FileBlockstore({ path: config.paths.blockStore })

      // Parse target
      const syncTarget = parseSyncTarget(target)

      if (syncTarget.type === 's3') {
        console.error('S3 sync not yet implemented. Use a local path for now.')
        process.exit(1)
      }

      // Status only
      if (options.status) {
        const status = await getSyncStatus(config.paths.commitsDir, syncTarget.path)

        if (globalOpts.json) {
          console.log(JSON.stringify(status, null, 2))
          return
        }

        console.log('')
        console.log(`Sync Status: ${syncTarget.path}`)
        console.log('')
        console.log(`Local snapshots:  ${status.local.length}`)
        console.log(`Remote snapshots: ${status.remote.length}`)
        console.log('')

        if (status.toPush.length > 0) {
          console.log(`To push (${status.toPush.length}):`)
          for (const rev of status.toPush.slice(0, 5)) {
            console.log(`  ${rev}`)
          }
          if (status.toPush.length > 5) {
            console.log(`  ... and ${status.toPush.length - 5} more`)
          }
        } else {
          console.log('Nothing to push')
        }

        console.log('')

        if (status.toPull.length > 0) {
          console.log(`To pull (${status.toPull.length}):`)
          for (const rev of status.toPull.slice(0, 5)) {
            console.log(`  ${rev}`)
          }
          if (status.toPull.length > 5) {
            console.log(`  ... and ${status.toPull.length - 5} more`)
          }
        } else {
          console.log('Nothing to pull')
        }

        return
      }

      // Determine direction
      const doPush = options.push
      const doPull = options.pull

      if (!doPush && !doPull) {
        // Default: bidirectional sync
        console.log('No direction specified. Use --push, --pull, or --status')
        console.log('')
        console.log('Showing sync status:')

        const status = await getSyncStatus(config.paths.commitsDir, syncTarget.path)
        console.log(`  To push: ${status.toPush.length} snapshots`)
        console.log(`  To pull: ${status.toPull.length} snapshots`)
        console.log('')
        console.log('Use --push or --pull to sync')
        return
      }

      // Push
      if (doPush) {
        console.log(`Pushing to ${syncTarget.path}...`)
        console.log('')

        const result = await pushToLocal(blockstore, config.paths.commitsDir, syncTarget.path, {
          revs: options.rev,
          onProgress: (rev, status) => {
            if (status === 'start') {
              process.stdout.write(`  ${rev} ... `)
            } else if (status === 'done') {
              console.log('done')
            } else if (status === 'skip') {
              if (globalOpts.verbose) {
                console.log(`  ${rev} ... skipped (exists)`)
              }
            } else if (status === 'error') {
              console.log('error')
            }
          },
        })

        console.log('')
        console.log('Push complete:')
        console.log(`  Pushed: ${result.snapshotsPushed.length} snapshots`)
        console.log(`  Transferred: ${formatSize(result.bytesTransferred)}`)

        if (result.errors.length > 0) {
          console.log('')
          console.log('Errors:')
          for (const err of result.errors) {
            console.log(`  ${err.snapshot}: ${err.error}`)
          }
        }
      }

      // Pull
      if (doPull) {
        console.log(`Pulling from ${syncTarget.path}...`)
        console.log('')

        const result = await pullFromLocal(blockstore, config.paths.commitsDir, syncTarget.path, {
          revs: options.rev,
          onProgress: (rev, status) => {
            if (status === 'start') {
              process.stdout.write(`  ${rev} ... `)
            } else if (status === 'done') {
              console.log('done')
            } else if (status === 'skip') {
              if (globalOpts.verbose) {
                console.log(`  ${rev} ... skipped (exists)`)
              }
            } else if (status === 'error') {
              console.log('error')
            }
          },
        })

        console.log('')
        console.log('Pull complete:')
        console.log(`  Pulled: ${result.snapshotsPulled.length} snapshots`)
        console.log(`  Transferred: ${formatSize(result.bytesTransferred)}`)

        if (result.errors.length > 0) {
          console.log('')
          console.log('Errors:')
          for (const err of result.errors) {
            console.log(`  ${err.snapshot}: ${err.error}`)
          }
        }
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
