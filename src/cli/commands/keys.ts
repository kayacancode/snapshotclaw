import { Command } from 'commander'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as readline from 'node:readline'
import { getSnapshotClawDir } from '../../config/index.js'
import { loadIdentity, generateKeypair, loadKeypair } from '../../identity/keys.js'

/**
 * Prompt for confirmation
 */
async function confirm(prompt: string): Promise<boolean> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  return new Promise((resolve) => {
    rl.question(`${prompt} (y/N): `, (answer) => {
      rl.close()
      resolve(answer.toLowerCase() === 'y' || answer.toLowerCase() === 'yes')
    })
  })
}

export function keysCommand(): Command {
  const cmd = new Command('keys')
    .description('Manage signing keys')

  // Show current key info
  cmd
    .command('show')
    .description('Show current signing key info')
    .action(async (options, command) => {
      const globalOpts = command.parent?.parent?.opts() ?? {}

      const identity = await loadIdentity()
      if (!identity) {
        console.error('No identity found. Run "snapshotclaw init" first.')
        process.exit(1)
      }

      if (globalOpts.json) {
        console.log(JSON.stringify(identity, null, 2))
        return
      }

      console.log('')
      console.log('Signing Key Info')
      console.log('================')
      console.log('')
      console.log(`DID:        ${identity.did}`)
      console.log(`Public Key: ${identity.publicKey}`)
      console.log(`Created:    ${new Date(identity.createdAt).toLocaleString()}`)
      console.log('')
      console.log('Key files:')
      console.log(`  ${path.join(getSnapshotClawDir(), 'identity.json')}`)
      console.log(`  ${path.join(getSnapshotClawDir(), 'signing.key')}`)
    })

  // Export public key
  cmd
    .command('export')
    .description('Export public key')
    .option('-o, --out <path>', 'Output file path')
    .action(async (options, command) => {
      const identity = await loadIdentity()
      if (!identity) {
        console.error('No identity found. Run "snapshotclaw init" first.')
        process.exit(1)
      }

      const exportData = {
        did: identity.did,
        publicKey: identity.publicKey,
        createdAt: identity.createdAt,
        exportedAt: new Date().toISOString(),
      }

      if (options.out) {
        await fs.writeFile(options.out, JSON.stringify(exportData, null, 2) + '\n')
        console.log(`Public key exported to ${options.out}`)
      } else {
        console.log(JSON.stringify(exportData, null, 2))
      }
    })

  // Rotate keys
  cmd
    .command('rotate')
    .description('Generate new signing keypair')
    .option('--force', 'Skip confirmation')
    .action(async (options) => {
      const currentIdentity = await loadIdentity()

      if (currentIdentity) {
        console.log('')
        console.log('WARNING: Rotating keys will:')
        console.log('  - Generate a new DID (identity)')
        console.log('  - Old signatures will no longer verify with the new key')
        console.log('  - You should re-export your public key')
        console.log('')
        console.log(`Current DID: ${currentIdentity.did}`)
        console.log('')

        if (!options.force) {
          const confirmed = await confirm('Are you sure you want to rotate keys?')
          if (!confirmed) {
            console.log('Aborted.')
            return
          }
        }

        // Backup old identity
        const snapshotClawDir = getSnapshotClawDir()
        const timestamp = Date.now()
        await fs.rename(
          path.join(snapshotClawDir, 'identity.json'),
          path.join(snapshotClawDir, `identity.${timestamp}.json.bak`),
        )
        await fs.rename(
          path.join(snapshotClawDir, 'signing.key'),
          path.join(snapshotClawDir, `signing.${timestamp}.key.bak`),
        )
        console.log('Old keys backed up')
      }

      console.log('Generating new keypair...')
      const newIdentity = await generateKeypair()

      console.log('')
      console.log('New signing key generated:')
      console.log(`  DID: ${newIdentity.did}`)
      console.log('')
      console.log('Remember to update your config if needed.')
    })

  // Verify a commit signature (standalone)
  cmd
    .command('verify-did <did>')
    .description('Check if a DID matches the current signing key')
    .action(async (did) => {
      const identity = await loadIdentity()
      if (!identity) {
        console.error('No identity found. Run "snapshotclaw init" first.')
        process.exit(1)
      }

      if (identity.did === did) {
        console.log('DID matches current signing key')
      } else {
        console.log('DID does NOT match current signing key')
        console.log(`  Expected: ${identity.did}`)
        console.log(`  Got:      ${did}`)
        process.exit(1)
      }
    })

  return cmd
}
