import { Command } from 'commander'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  getSnapshotClawDir,
  createDefaultConfig,
  saveConfig,
  isInitialized,
} from '../../config/index.js'
import { generateKeypair } from '../../identity/keys.js'

export function initCommand(): Command {
  const cmd = new Command('init')
    .description('Initialize SnapshotClaw for this OpenClaw instance')
    .option('--name <name>', 'Instance name')
    .option('--force', 'Reinitialize even if already initialized')
    .action(async (options) => {
      const snapshotClawDir = getSnapshotClawDir()

      // Check if already initialized
      if (await isInitialized()) {
        if (!options.force) {
          console.log(`SnapshotClaw already initialized at ${snapshotClawDir}`)
          console.log('Use --force to reinitialize')
          return
        }
        console.log('Reinitializing...')
      }

      console.log(`Initializing SnapshotClaw at ${snapshotClawDir}`)

      // Create directory structure
      await fs.mkdir(snapshotClawDir, { recursive: true })
      await fs.mkdir(path.join(snapshotClawDir, 'blocks'), { recursive: true })
      await fs.mkdir(path.join(snapshotClawDir, 'commits'), { recursive: true })

      // Generate signing keypair
      console.log('Generating signing keypair...')
      const identity = await generateKeypair()
      console.log(`DID: ${identity.did}`)

      // Create config with DID
      const config = createDefaultConfig(options.name)
      config.instance.did = identity.did
      await saveConfig(config)

      console.log('')
      console.log('SnapshotClaw initialized successfully!')
      console.log('')
      console.log('Next steps:')
      console.log('  snapshotclaw create --name "initial"  # Create first snapshot')
      console.log('  snapshotclaw list                     # List snapshots')
    })

  return cmd
}
