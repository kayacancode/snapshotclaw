#!/usr/bin/env node

import { Command } from 'commander'
import { initCommand } from './commands/init.js'
import { createCommand } from './commands/create.js'
import { listCommand } from './commands/list.js'
import { showCommand } from './commands/show.js'
import { diffCommand } from './commands/diff.js'
import { restoreCommand } from './commands/restore.js'
import { exportCommand } from './commands/export.js'
import { importCommand } from './commands/import.js'
import { keysCommand } from './commands/keys.js'
import { verifyCommand } from './commands/verify.js'
import { syncCommand } from './commands/sync.js'
import { gcCommand } from './commands/gc.js'
import { logCommand } from './commands/log.js'
import { configCommand } from './commands/config.js'

const program = new Command()

program
  .name('snapshotclaw')
  .description('Content-addressed versioning for AI agent state')
  .version('0.1.0')

// Global options
program
  .option('--openclaw-dir <path>', 'Override OpenClaw state directory')
  .option('--workspace <path>', 'Override workspace directory')
  .option('--store <path>', 'Override block store location')
  .option('-v, --verbose', 'Verbose output')
  .option('--json', 'JSON output')

// Commands
program.addCommand(initCommand())
program.addCommand(createCommand())
program.addCommand(listCommand())
program.addCommand(showCommand())
program.addCommand(diffCommand())
program.addCommand(restoreCommand())
program.addCommand(exportCommand())
program.addCommand(importCommand())
program.addCommand(syncCommand())
program.addCommand(gcCommand())
program.addCommand(logCommand())
program.addCommand(keysCommand())
program.addCommand(verifyCommand())
program.addCommand(configCommand())

program.parse()
