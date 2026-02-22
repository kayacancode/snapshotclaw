import { Command } from 'commander'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { loadConfig, saveConfig, getSnapshotClawDir } from '../../config/index.js'

export function configCommand(): Command {
  const cmd = new Command('config')
    .description('Manage SnapshotClaw configuration')

  // Show current config
  cmd
    .command('show')
    .description('Show current configuration')
    .action(async (options, command) => {
      const globalOpts = command.parent?.parent?.opts() ?? {}

      const config = await loadConfig()

      if (globalOpts.json) {
        console.log(JSON.stringify(config, null, 2))
        return
      }

      console.log('')
      console.log('SnapshotClaw Configuration')
      console.log('==========================')
      console.log('')
      console.log('Instance:')
      console.log(`  DID:  ${config.instance.did ?? 'not set'}`)
      console.log(`  Name: ${config.instance.name}`)
      console.log('')
      console.log('Paths:')
      console.log(`  State dir:   ${config.paths.stateDir}`)
      console.log(`  Workspace:   ${config.paths.workspace}`)
      console.log(`  Block store: ${config.paths.blockStore}`)
      console.log(`  Commits:     ${config.paths.commitsDir}`)
      console.log('')
      console.log('Retention:')
      console.log(`  Max snapshots: ${config.retention.maxSnapshots}`)
      console.log(`  Auto GC:       ${config.retention.autoGC}`)
      console.log('')
      console.log('Encryption:')
      console.log(`  Cipher: ${config.encryption.cipher}`)
      console.log(`  KDF:    ${config.encryption.kdf}`)
      console.log('')
      console.log(`Config file: ${path.join(getSnapshotClawDir(), 'config.json')}`)
    })

  // Get a specific config value
  cmd
    .command('get <key>')
    .description('Get a configuration value (dot notation)')
    .action(async (key, options, command) => {
      const config = await loadConfig()

      const value = getNestedValue(config, key)

      if (value === undefined) {
        console.error(`Key not found: ${key}`)
        process.exit(1)
      }

      if (typeof value === 'object') {
        console.log(JSON.stringify(value, null, 2))
      } else {
        console.log(value)
      }
    })

  // Set a config value
  cmd
    .command('set <key> <value>')
    .description('Set a configuration value (dot notation)')
    .action(async (key, value, options, command) => {
      const config = await loadConfig()

      // Parse value (try JSON first, fall back to string)
      let parsedValue: unknown
      try {
        parsedValue = JSON.parse(value)
      } catch {
        parsedValue = value
      }

      setNestedValue(config, key, parsedValue)
      await saveConfig(config)

      console.log(`Set ${key} = ${JSON.stringify(parsedValue)}`)
    })

  // Edit config in editor
  cmd
    .command('edit')
    .description('Open configuration in editor')
    .action(async () => {
      const configPath = path.join(getSnapshotClawDir(), 'config.json')
      const editor = process.env.EDITOR || 'vim'

      console.log(`Opening ${configPath} in ${editor}...`)

      const { spawn } = await import('node:child_process')
      const child = spawn(editor, [configPath], { stdio: 'inherit' })

      await new Promise<void>((resolve) => {
        child.on('close', () => resolve())
      })
    })

  // Add a sync target
  cmd
    .command('add-sync <name> <target>')
    .description('Add a sync target')
    .action(async (name, target, options, command) => {
      const config = await loadConfig()

      if (!config.sync) {
        (config as unknown as { sync: { targets: Array<{ name: string; path: string }> } }).sync = { targets: [] }
      }

      const syncConfig = config as unknown as { sync: { targets: Array<{ name: string; path: string }> } }
      syncConfig.sync.targets.push({ name, path: target })

      await saveConfig(config)
      console.log(`Added sync target: ${name} -> ${target}`)
    })

  // List sync targets
  cmd
    .command('list-sync')
    .description('List configured sync targets')
    .action(async () => {
      const config = await loadConfig()
      const syncConfig = config as unknown as { sync?: { targets?: Array<{ name: string; path: string }> } }

      const targets = syncConfig.sync?.targets ?? []

      if (targets.length === 0) {
        console.log('No sync targets configured.')
        console.log('Use "snapshotclaw config add-sync <name> <path>" to add one.')
        return
      }

      console.log('')
      console.log('Sync Targets:')
      for (const target of targets) {
        console.log(`  ${target.name}: ${target.path}`)
      }
    })

  return cmd
}

function getNestedValue(obj: unknown, path: string): unknown {
  const parts = path.split('.')
  let current = obj

  for (const part of parts) {
    if (current === null || current === undefined) {
      return undefined
    }
    if (typeof current !== 'object') {
      return undefined
    }
    current = (current as Record<string, unknown>)[part]
  }

  return current
}

function setNestedValue(obj: unknown, path: string, value: unknown): void {
  const parts = path.split('.')
  let current = obj as Record<string, unknown>

  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i]
    if (!(part in current) || typeof current[part] !== 'object') {
      current[part] = {}
    }
    current = current[part] as Record<string, unknown>
  }

  current[parts[parts.length - 1]] = value
}
