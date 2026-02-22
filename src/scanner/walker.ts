import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { CollectionType, ScannedFile } from '../collections/types.js'
import { COLLECTIONS, SENSITIVE_PATTERNS } from '../collections/types.js'

/**
 * Options for scanning directories
 */
export interface ScanOptions {
  /** OpenClaw state directory (default: ~/.openclaw) */
  stateDir: string
  /** Workspace directory (default: ~/clawd) */
  workspaceDir?: string
  /** Additional directories to scan */
  extraDirs?: string[]
  /** Collection-specific overrides */
  collections?: Partial<Record<CollectionType, { include?: string[]; exclude?: string[] }>>
}

/**
 * Result of scanning directories
 */
export interface ScanResult {
  /** All scanned files */
  files: ScannedFile[]
  /** Total size in bytes */
  totalSize: number
  /** Count by collection */
  byCollection: Record<CollectionType, number>
  /** Errors encountered during scan */
  errors: Array<{ path: string; error: string }>
}

/**
 * Scan OpenClaw state directories and classify files into collections
 */
export async function scanDirectories(options: ScanOptions): Promise<ScanResult> {
  const files: ScannedFile[] = []
  const errors: Array<{ path: string; error: string }> = []
  const byCollection: Record<CollectionType, number> = {
    config: 0,
    credentials: 0,
    identity: 0,
    cron: 0,
    sessions: 0,
    memory: 0,
    workspace: 0,
    agents: 0,
    devices: 0,
    blobs: 0,
  }

  // Scan state directory (non-workspace collections)
  const stateCollections: CollectionType[] = [
    'config',
    'credentials',
    'identity',
    'cron',
    'sessions',
    'agents',
    'devices',
  ]

  for (const collection of stateCollections) {
    const collectionInfo = COLLECTIONS[collection]
    const sourceDir = collectionInfo.sourceDir
      ? path.join(options.stateDir, collectionInfo.sourceDir)
      : options.stateDir

    const scanned = await scanCollection(
      sourceDir,
      collection,
      collectionInfo.include,
      collectionInfo.exclude || [],
      options.collections?.[collection],
    )

    for (const file of scanned.files) {
      files.push(file)
      byCollection[collection]++
    }

    errors.push(...scanned.errors)
  }

  // Scan workspace directory
  if (options.workspaceDir) {
    const workspaceInfo = COLLECTIONS.workspace
    const scanned = await scanCollection(
      options.workspaceDir,
      'workspace',
      workspaceInfo.include,
      workspaceInfo.exclude || [],
      options.collections?.workspace,
    )

    for (const file of scanned.files) {
      files.push(file)
      byCollection.workspace++
    }

    errors.push(...scanned.errors)

    // Also scan memory directory in workspace
    const memoryDir = path.join(options.workspaceDir, 'memory')
    const memoryInfo = COLLECTIONS.memory
    const memoryScanned = await scanCollection(
      memoryDir,
      'memory',
      memoryInfo.include,
      memoryInfo.exclude || [],
      options.collections?.memory,
    )

    for (const file of memoryScanned.files) {
      // Reclassify as memory, not workspace
      file.collection = 'memory'
      files.push(file)
      byCollection.memory++
    }

    errors.push(...memoryScanned.errors)
  }

  // Calculate total size
  const totalSize = files.reduce((sum, f) => sum + f.size, 0)

  return { files, totalSize, byCollection, errors }
}

/**
 * Scan a single collection's files
 */
async function scanCollection(
  baseDir: string,
  collection: CollectionType,
  include: string[],
  exclude: string[],
  overrides?: { include?: string[]; exclude?: string[] },
): Promise<{ files: ScannedFile[]; errors: Array<{ path: string; error: string }> }> {
  const files: ScannedFile[] = []
  const errors: Array<{ path: string; error: string }> = []

  const includePatterns = overrides?.include ?? include
  const excludePatterns = [...exclude, ...(overrides?.exclude ?? [])]

  try {
    await fs.access(baseDir)
  } catch {
    // Directory doesn't exist, skip
    return { files, errors }
  }

  await walkDirectory(baseDir, baseDir, collection, includePatterns, excludePatterns, files, errors)

  return { files, errors }
}

/**
 * Recursively walk a directory
 */
async function walkDirectory(
  currentDir: string,
  baseDir: string,
  collection: CollectionType,
  include: string[],
  exclude: string[],
  files: ScannedFile[],
  errors: Array<{ path: string; error: string }>,
): Promise<void> {
  let entries
  try {
    entries = await fs.readdir(currentDir, { withFileTypes: true })
  } catch (err) {
    errors.push({
      path: currentDir,
      error: (err as Error).message,
    })
    return
  }

  for (const entry of entries) {
    const absolutePath = path.join(currentDir, entry.name)
    const relativePath = path.relative(baseDir, absolutePath)

    // Check exclusions first
    if (matchesAnyPattern(relativePath, exclude)) {
      continue
    }

    if (entry.isDirectory()) {
      // Recurse into subdirectory
      await walkDirectory(absolutePath, baseDir, collection, include, exclude, files, errors)
    } else if (entry.isFile()) {
      // Check if file matches include patterns
      if (!matchesAnyPattern(relativePath, include)) {
        continue
      }

      try {
        const stats = await fs.stat(absolutePath)
        const sensitive = isSensitivePath(relativePath)

        // Create AT Protocol-style path
        const recordPath = `${collection}/${relativePath.replace(/\\/g, '/')}`

        files.push({
          path: recordPath,
          absolutePath,
          collection,
          sensitive,
          size: stats.size,
          mtime: stats.mtime,
        })
      } catch (err) {
        errors.push({
          path: absolutePath,
          error: (err as Error).message,
        })
      }
    }
  }
}

/**
 * Check if a path matches any of the given glob patterns
 * Simplified glob matching (supports * and **)
 */
function matchesAnyPattern(filePath: string, patterns: string[]): boolean {
  for (const pattern of patterns) {
    if (matchGlob(filePath, pattern)) {
      return true
    }
  }
  return false
}

/**
 * Simple glob pattern matching
 */
function matchGlob(filePath: string, pattern: string): boolean {
  // Normalize paths
  const normalizedPath = filePath.replace(/\\/g, '/')
  const normalizedPattern = pattern.replace(/\\/g, '/')

  // Handle ** (match any directory depth)
  if (normalizedPattern.includes('**')) {
    const regex = normalizedPattern
      .replace(/\*\*/g, '___GLOBSTAR___')
      .replace(/\*/g, '[^/]*')
      .replace(/___GLOBSTAR___/g, '.*')
      .replace(/\./g, '\\.')

    return new RegExp(`^${regex}$`).test(normalizedPath)
  }

  // Handle * (match within single path segment)
  const regex = normalizedPattern.replace(/\*/g, '[^/]*').replace(/\./g, '\\.')

  return new RegExp(`^${regex}$`).test(normalizedPath)
}

/**
 * Check if a path should be treated as sensitive
 */
function isSensitivePath(filePath: string): boolean {
  const collectionInfo = Object.values(COLLECTIONS).find((c) =>
    filePath.startsWith(c.name + '/'),
  )

  if (collectionInfo?.sensitive) {
    return true
  }

  return matchesAnyPattern(filePath, SENSITIVE_PATTERNS)
}
