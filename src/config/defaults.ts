import * as os from 'node:os'
import * as path from 'node:path'

/**
 * SnapshotClaw configuration
 */
export interface SnapshotClawConfig {
  version: number
  instance: {
    did: string | null
    name: string
  }
  paths: {
    stateDir: string
    workspace: string
    blockStore: string
    commitsDir: string
  }
  collections: {
    [key: string]: {
      include?: string[]
      exclude?: string[]
      sensitive?: boolean
    }
  }
  encryption: {
    cipher: string
    kdf: string
    kdfParams: {
      memory: number
      iterations: number
      parallelism: number
    }
  }
  retention: {
    maxSnapshots: number
    autoGC: boolean
  }
  hooks: {
    preSnapshot: string | null
    postSnapshot: string | null
    preRestore: string | null
    postRestore: string | null
  }
}

/**
 * Get the default SnapshotClaw directory
 */
export function getSnapshotClawDir(): string {
  return path.join(os.homedir(), '.snapshotclaw')
}

/**
 * Get the default OpenClaw state directory
 */
export function getOpenClawDir(): string {
  return path.join(os.homedir(), '.openclaw')
}

/**
 * Get the default workspace directory
 */
export function getWorkspaceDir(): string {
  return path.join(os.homedir(), 'clawd')
}

/**
 * Create default configuration
 */
export function createDefaultConfig(instanceName?: string): SnapshotClawConfig {
  const snapshotClawDir = getSnapshotClawDir()

  return {
    version: 1,
    instance: {
      did: null, // Set during init when keypair is generated
      name: instanceName ?? os.hostname(),
    },
    paths: {
      stateDir: getOpenClawDir(),
      workspace: getWorkspaceDir(),
      blockStore: path.join(snapshotClawDir, 'blocks'),
      commitsDir: path.join(snapshotClawDir, 'commits'),
    },
    collections: {
      config: {
        include: ['openclaw.json', 'clawdbot.json', '.env'],
        sensitive: false,
      },
      credentials: {
        include: ['credentials/**'],
        sensitive: true,
      },
      identity: {
        include: ['identity/**'],
        sensitive: true,
      },
      cron: {
        include: ['cron/jobs.json', 'cron/runs/**'],
      },
      sessions: {
        include: ['agents/*/sessions/**'],
      },
      memory: {
        include: ['memory/**'],
        exclude: ['*.sqlite-wal', '*.sqlite-shm'],
      },
      workspace: {
        include: ['**'],
        exclude: ['node_modules/**', '.git/**', '*.sqlite-wal', '*.tmp'],
      },
    },
    encryption: {
      cipher: 'aes-256-gcm',
      kdf: 'argon2id',
      kdfParams: {
        memory: 65536,
        iterations: 3,
        parallelism: 4,
      },
    },
    retention: {
      maxSnapshots: 50,
      autoGC: true,
    },
    hooks: {
      preSnapshot: null,
      postSnapshot: null,
      preRestore: null,
      postRestore: 'openclaw doctor',
    },
  }
}
