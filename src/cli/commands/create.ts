import { Command } from 'commander'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as readline from 'node:readline'
import { CID } from 'multiformats/cid'
import { loadConfig, getSnapshotClawDir } from '../../config/index.js'
import { FileBlockstore } from '../../storage/blockstore.js'
import { scanDirectories } from '../../scanner/walker.js'
import { createSnapshot } from '../../repo/snapshot.js'

/**
 * Prompt for passphrase (hidden input)
 */
async function promptPassphrase(prompt: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  return new Promise((resolve) => {
    // Hide input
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
          // Ctrl+C
          process.exit(1)
        } else if (char === '\u007F') {
          // Backspace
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

export function createCommand(): Command {
  const cmd = new Command('create')
    .description('Create a new snapshot')
    .option('--name <name>', 'Snapshot name')
    .option('-m, --message <message>', 'Snapshot message')
    .option('--encrypt', 'Encrypt sensitive files (will prompt for passphrase)')
    .option('--passphrase <passphrase>', 'Passphrase for encryption (not recommended, use --encrypt instead)')
    .action(async (options, command) => {
      const globalOpts = command.parent?.opts() ?? {}

      // Load config
      const config = await loadConfig()

      // Get paths from config or CLI overrides
      const stateDir = globalOpts.openclawDir ?? config.paths.stateDir
      const workspaceDir = globalOpts.workspace ?? config.paths.workspace
      const blockStorePath = globalOpts.store ?? config.paths.blockStore

      // Initialize blockstore
      const blockstore = new FileBlockstore({ path: blockStorePath })
      await blockstore.init()

      // Scan directories
      console.log('Scanning state directories...')
      const scanResult = await scanDirectories({
        stateDir,
        workspaceDir,
        collections: config.collections,
      })

      if (scanResult.files.length === 0) {
        console.log('No files found to snapshot.')
        return
      }

      const sensitiveCount = scanResult.files.filter((f) => f.sensitive).length
      console.log(`Found ${scanResult.files.length} files (${formatSize(scanResult.totalSize)})`)
      if (sensitiveCount > 0) {
        console.log(`  ${sensitiveCount} sensitive files`)
      }

      // Handle encryption
      let passphrase: string | undefined
      if (options.passphrase) {
        passphrase = options.passphrase
      } else if (options.encrypt && sensitiveCount > 0) {
        passphrase = await promptPassphrase('Encryption passphrase: ')
        const confirm = await promptPassphrase('Confirm passphrase: ')
        if (passphrase !== confirm) {
          console.error('Passphrases do not match')
          process.exit(1)
        }
        if (passphrase.length < 8) {
          console.error('Passphrase must be at least 8 characters')
          process.exit(1)
        }
      }

      // Check for previous commit
      let prevCommit: CID | undefined
      const latestPath = path.join(config.paths.commitsDir, 'latest')
      try {
        const latestCid = await fs.readFile(latestPath, 'utf-8')
        prevCommit = CID.parse(latestCid.trim())
      } catch {
        // No previous commit
      }

      // Create snapshot
      console.log('Creating snapshot...')
      const result = await createSnapshot(scanResult.files, blockstore, {
        name: options.name,
        message: options.message,
        prevCommit,
        passphrase,
      })

      // Update latest pointer
      await fs.mkdir(config.paths.commitsDir, { recursive: true })
      await fs.writeFile(latestPath, result.commitCid.toString())

      // Save commit metadata for listing
      const commitMeta = {
        cid: result.commitCid.toString(),
        rev: result.rev,
        name: options.name ?? null,
        message: options.message ?? null,
        recordCount: result.recordCount,
        totalSize: result.totalSize,
        createdAt: new Date().toISOString(),
      }

      await fs.writeFile(
        path.join(config.paths.commitsDir, `${result.rev}.json`),
        JSON.stringify(commitMeta, null, 2),
      )

      console.log('')
      console.log('Snapshot created:')
      console.log(`  Rev:     ${result.rev}`)
      console.log(`  CID:     ${result.commitCid}`)
      console.log(`  Root:    ${result.rootCid}`)
      console.log(`  Records: ${result.recordCount}`)
      console.log(`  Size:    ${formatSize(result.totalSize)}`)
      console.log(`  Blocks:  ${result.newBlocks} new`)
      if (result.encryptedCount > 0) {
        console.log(`  Encrypted: ${result.encryptedCount} files`)
      }

      if (globalOpts.json) {
        console.log(JSON.stringify(result, null, 2))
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
