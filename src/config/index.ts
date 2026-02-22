import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  type SnapshotClawConfig,
  createDefaultConfig,
  getSnapshotClawDir,
} from './defaults.js'

export { type SnapshotClawConfig, createDefaultConfig, getSnapshotClawDir }
export { getOpenClawDir, getWorkspaceDir } from './defaults.js'

/**
 * Load SnapshotClaw configuration
 */
export async function loadConfig(configPath?: string): Promise<SnapshotClawConfig> {
  const configFile = configPath ?? path.join(getSnapshotClawDir(), 'config.json')

  try {
    const content = await fs.readFile(configFile, 'utf-8')
    const config = JSON.parse(content) as Partial<SnapshotClawConfig>

    // Merge with defaults to ensure all fields exist
    const defaults = createDefaultConfig()
    return deepMerge(defaults, config) as SnapshotClawConfig
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(
        `SnapshotClaw not initialized. Run 'snapshotclaw init' first.`,
      )
    }
    throw err
  }
}

/**
 * Save SnapshotClaw configuration
 */
export async function saveConfig(
  config: SnapshotClawConfig,
  configPath?: string,
): Promise<void> {
  const configFile = configPath ?? path.join(getSnapshotClawDir(), 'config.json')

  await fs.mkdir(path.dirname(configFile), { recursive: true })
  await fs.writeFile(configFile, JSON.stringify(config, null, 2) + '\n')
}

/**
 * Check if SnapshotClaw is initialized
 */
export async function isInitialized(baseDir?: string): Promise<boolean> {
  const dir = baseDir ?? getSnapshotClawDir()
  const configFile = path.join(dir, 'config.json')

  try {
    await fs.access(configFile)
    return true
  } catch {
    return false
  }
}

/**
 * Deep merge two objects
 */
function deepMerge<T extends Record<string, unknown>>(
  target: T,
  source: Partial<T>,
): T {
  const result = { ...target }

  for (const key in source) {
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      const sourceValue = source[key]
      const targetValue = target[key]

      if (
        sourceValue !== null &&
        typeof sourceValue === 'object' &&
        !Array.isArray(sourceValue) &&
        targetValue !== null &&
        typeof targetValue === 'object' &&
        !Array.isArray(targetValue)
      ) {
        (result as Record<string, unknown>)[key] = deepMerge(
          targetValue as Record<string, unknown>,
          sourceValue as Record<string, unknown>,
        )
      } else if (sourceValue !== undefined) {
        (result as Record<string, unknown>)[key] = sourceValue
      }
    }
  }

  return result
}
