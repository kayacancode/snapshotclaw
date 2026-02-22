/**
 * Collection types for OpenClaw state
 *
 * Each collection maps to a specific type of AI agent state.
 * Paths follow AT Protocol convention: <collection>/<record-key>
 */

export type CollectionType =
  | 'config'
  | 'credentials'
  | 'identity'
  | 'cron'
  | 'sessions'
  | 'memory'
  | 'workspace'
  | 'agents'
  | 'devices'
  | 'blobs'

/**
 * Collection metadata
 */
export interface CollectionInfo {
  /** Collection name */
  name: CollectionType
  /** Human-readable description */
  description: string
  /** Whether records in this collection should be encrypted */
  sensitive: boolean
  /** File patterns to include (glob) */
  include: string[]
  /** File patterns to exclude (glob) */
  exclude?: string[]
  /** Source directory (relative to state dir) */
  sourceDir?: string
}

/**
 * A scanned file with collection classification
 */
export interface ScannedFile {
  /** AT Protocol-style path: collection/record-key */
  path: string
  /** Absolute file system path */
  absolutePath: string
  /** Collection this file belongs to */
  collection: CollectionType
  /** Whether this file contains sensitive data */
  sensitive: boolean
  /** File size in bytes */
  size: number
  /** Last modified time */
  mtime: Date
}

/**
 * Record stored in the repository
 */
export interface SnapshotRecord {
  /** AT Protocol-style path */
  path: string
  /** Raw file content (may be encrypted) */
  content: Uint8Array
  /** Record metadata */
  meta: RecordMeta
}

/**
 * Record metadata
 */
export interface RecordMeta {
  /** File size in bytes */
  size: number
  /** Last modified timestamp (ISO 8601) */
  mtime: string
  /** File permissions (octal) */
  mode: number
  /** Whether content is encrypted */
  encrypted: boolean
  /** Content encoding */
  encoding: 'utf-8' | 'binary'
  /** Original file checksum (sha256) */
  checksum: string
}

/**
 * Default collection configurations
 */
export const COLLECTIONS: Record<CollectionType, CollectionInfo> = {
  config: {
    name: 'config',
    description: 'Gateway and agent configuration',
    sensitive: false,
    include: ['openclaw.json', 'clawdbot.json', '*.json'],
    exclude: ['package*.json'],
  },
  credentials: {
    name: 'credentials',
    description: 'OAuth tokens and channel authentication',
    sensitive: true,
    include: ['credentials/**/*'],
  },
  identity: {
    name: 'identity',
    description: 'Device identity and signing keys',
    sensitive: true,
    include: ['identity/**/*'],
  },
  cron: {
    name: 'cron',
    description: 'Scheduled jobs and run history',
    sensitive: false,
    include: ['cron/**/*'],
  },
  sessions: {
    name: 'sessions',
    description: 'Conversation session logs',
    sensitive: false,
    include: ['agents/*/sessions/**/*'],
  },
  memory: {
    name: 'memory',
    description: 'Workspace memory files',
    sensitive: false,
    include: ['memory/**/*'],
    exclude: ['*.sqlite-wal', '*.sqlite-shm'],
  },
  workspace: {
    name: 'workspace',
    description: 'User workspace files',
    sensitive: false,
    include: ['**/*'],
    exclude: [
      'node_modules/**',
      '.git/**',
      '*.sqlite-wal',
      '*.sqlite-shm',
      '*.tmp',
      '.DS_Store',
    ],
  },
  agents: {
    name: 'agents',
    description: 'Per-agent configuration and state',
    sensitive: false,
    include: ['agents/*/config.json', 'agents/*/state.json'],
  },
  devices: {
    name: 'devices',
    description: 'Paired device registry',
    sensitive: false,
    include: ['devices/**/*'],
  },
  blobs: {
    name: 'blobs',
    description: 'Large binary objects',
    sensitive: false,
    include: [],
  },
}

/**
 * Sensitive file patterns that should always be encrypted
 */
export const SENSITIVE_PATTERNS = [
  '.env',
  '.env.*',
  '*.key',
  '*.pem',
  '**/credentials/**',
  '**/identity/**',
  '**/secrets/**',
]
