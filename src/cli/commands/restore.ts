import { Command } from 'commander'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as readline from 'node:readline'
import { CID } from 'multiformats/cid'
import { loadConfig } from '../../config/index.js'
import { FileBlockstore } from '../../storage/blockstore.js'
import { loadCommit, loadRecords } from '../../repo/snapshot.js'
import { restoreFromCommit } from '../../repo/restore.js'

/**
 * Prompt for passphrase (hidden input)
 */
async function promptPassphrase(prompt: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  return new Promise((resolve) => {
    const stdin = process.stdin
    if (stdin.isTTY) {
      process.stdout.write(prompt)
      let passphrase = ''

      stdin.setRawMode(true)
      stdin.resume()
      stdin.setEncoding('utf8')

      const onData = (char: string) => {
        if (char === '\n' || char === '\r') {
          stdin.setRawMode(false)
          stdin.removeListener('data', onData)
          rl.close()
          console.log('')
          resolve(passphrase)
        } else if (char === '\u0003') {
          process.exit(1)
        } else if (char === '\u007F') {
          passphrase = passphrase.slice(0, -1)
        } else {
          passphrase += char
        }
      }

      stdin.on('data', onData)
    } else {
      rl.question(prompt, (answer) => {
        rl.close()
        resolve(answer)
      })
    }
  })
}

export function restoreCommand(): Command {
  const cmd = new Command('restore')
    .description('Restore state from a snapshot')
    .argument('<rev>', 'Snapshot revision or name')
    .option('--dry-run', 'Preview changes without applying')
    .option('--skip-secrets', 'Skip encrypted/sensitive files')
    .option('--decrypt', 'Decrypt sensitive files (will prompt for passphrase)')
    .option('--passphrase <passphrase>', 'Passphrase for decryption')
    .option('--no-backup', 'Skip creating pre-restore backup snapshot')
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

      // Load commit
      const commit = await loadCommit(commitCid, blockstore)
      if (!commit) {
        console.error(`Failed to load commit: ${commitCid}`)
        process.exit(1)
      }

      console.log('')
      console.log(`Restoring from snapshot: ${commit.rev}`)
      if (commit.name) {
        console.log(`Name: ${commit.name}`)
      }
      console.log(`Created: ${new Date(commit.createdAt).toLocaleString()}`)
      console.log('')

      if (options.dryRun) {
        console.log('DRY RUN - No changes will be made')
        console.log('')
      }

      // Check for encrypted records
      const records = await loadRecords(commit, blockstore)
      const encryptedCount = records.filter((r) => r.meta.encrypted).length

      // Handle decryption passphrase
      let passphrase: string | undefined
      if (encryptedCount > 0 && !options.skipSecrets) {
        if (options.passphrase) {
          passphrase = options.passphrase
        } else if (options.decrypt) {
          console.log(`Found ${encryptedCount} encrypted files`)
          passphrase = await promptPassphrase('Decryption passphrase: ')
        } else {
          console.log(`Note: ${encryptedCount} encrypted files will be skipped (use --decrypt to restore them)`)
        }
      }

      // Get target directories
      const stateDir = globalOpts.openclawDir ?? config.paths.stateDir
      const workspaceDir = globalOpts.workspace ?? config.paths.workspace

      // Restore files
      const result = await restoreFromCommit(commit, blockstore, {
        targets: { stateDir, workspaceDir },
        dryRun: options.dryRun,
        skipSecrets: options.skipSecrets,
        passphrase,
        onFile: (filePath, action) => {
          if (globalOpts.verbose || options.dryRun) {
            const prefix = { create: '+', update: '~', skip: '-', decrypt: '*' }[action]
            console.log(`${prefix} ${filePath}`)
          }
        },
      })

      if (globalOpts.json) {
        console.log(JSON.stringify(result, null, 2))
        return
      }

      console.log('')
      console.log('Restore complete:')
      console.log(`  Created: ${result.created.length} files`)
      console.log(`  Updated: ${result.updated.length} files`)
      console.log(`  Skipped: ${result.skipped.length} files`)

      if (result.errors.length > 0) {
        console.log('')
        console.log('Errors:')
        for (const err of result.errors) {
          console.log(`  ${err.path}: ${err.error}`)
        }
      }

      if (!options.dryRun && config.hooks.postRestore) {
        console.log('')
        console.log(`Running post-restore hook: ${config.hooks.postRestore}`)
        // Hook execution would go here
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
