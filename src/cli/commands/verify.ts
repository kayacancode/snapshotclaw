import { Command } from 'commander'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { CID } from 'multiformats/cid'
import { loadConfig } from '../../config/index.js'
import { FileBlockstore } from '../../storage/blockstore.js'
import { loadCommit, loadRecords } from '../../repo/snapshot.js'

export function verifyCommand(): Command {
  const cmd = new Command('verify')
    .description('Verify snapshot integrity and signature')
    .argument('<rev>', 'Snapshot revision or name')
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
      console.log(`Verifying snapshot: ${commit.rev}`)
      console.log('')

      const results: Array<{ check: string; status: 'pass' | 'fail' | 'skip'; detail?: string }> = []

      // 1. Verify commit structure
      console.log('Checking commit structure...')
      if (commit.did && commit.version && commit.data && commit.rev) {
        results.push({ check: 'Commit structure', status: 'pass' })
      } else {
        results.push({ check: 'Commit structure', status: 'fail', detail: 'Missing required fields' })
      }

      // 2. Verify signature
      console.log('Checking signature...')
      if (commit.sig) {
        try {
          const verified = await verifySignature(commit)
          if (verified) {
            results.push({ check: 'Signature', status: 'pass', detail: `Signed by ${commit.did}` })
          } else {
            results.push({ check: 'Signature', status: 'fail', detail: 'Invalid signature' })
          }
        } catch (err) {
          results.push({ check: 'Signature', status: 'fail', detail: (err as Error).message })
        }
      } else {
        results.push({ check: 'Signature', status: 'skip', detail: 'No signature present' })
      }

      // 3. Verify tree integrity
      console.log('Checking tree integrity...')
      try {
        const treeBytes = await blockstore.get(commit.data)
        if (treeBytes) {
          results.push({ check: 'Tree root', status: 'pass' })
        } else {
          results.push({ check: 'Tree root', status: 'fail', detail: 'Tree root not found' })
        }
      } catch (err) {
        results.push({ check: 'Tree root', status: 'fail', detail: (err as Error).message })
      }

      // 4. Verify all records are accessible
      console.log('Checking records...')
      try {
        const records = await loadRecords(commit, blockstore)
        let encryptedCount = 0
        let missingCount = 0

        for (const record of records) {
          if (record.meta.encrypted) {
            encryptedCount++
          }
        }

        results.push({
          check: 'Records',
          status: 'pass',
          detail: `${records.length} records (${encryptedCount} encrypted)`,
        })
      } catch (err) {
        results.push({ check: 'Records', status: 'fail', detail: (err as Error).message })
      }

      // 5. Verify commit chain (if prev exists)
      if (commit.prev) {
        console.log('Checking commit chain...')
        try {
          const prevCommit = await loadCommit(commit.prev, blockstore)
          if (prevCommit) {
            results.push({ check: 'Commit chain', status: 'pass', detail: `Previous: ${prevCommit.rev}` })
          } else {
            results.push({ check: 'Commit chain', status: 'fail', detail: 'Previous commit not found' })
          }
        } catch (err) {
          results.push({ check: 'Commit chain', status: 'fail', detail: (err as Error).message })
        }
      }

      // Print results
      console.log('')
      console.log('Results:')
      console.log('--------')

      let allPassed = true
      for (const result of results) {
        const icon = result.status === 'pass' ? '✓' : result.status === 'fail' ? '✗' : '-'
        const status = result.status.toUpperCase().padEnd(4)
        const detail = result.detail ? ` (${result.detail})` : ''
        console.log(`  ${icon} ${status} ${result.check}${detail}`)

        if (result.status === 'fail') {
          allPassed = false
        }
      }

      console.log('')
      if (allPassed) {
        console.log('All checks passed!')
      } else {
        console.log('Some checks failed.')
        process.exit(1)
      }

      if (globalOpts.json) {
        console.log(JSON.stringify({ commit: commit.rev, results }, null, 2))
      }
    })

  return cmd
}

async function findCommit(revOrName: string, commitsDir: string): Promise<CID | null> {
  try {
    return CID.parse(revOrName)
  } catch {
    // Not a CID
  }

  const revPath = path.join(commitsDir, `${revOrName}.json`)
  try {
    const content = await fs.readFile(revPath, 'utf-8')
    const meta = JSON.parse(content)
    return CID.parse(meta.cid)
  } catch {
    // Not found
  }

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

async function verifySignature(commit: {
  did: string
  version: number
  data: CID
  rev: string
  prev: CID | null
  message: string | null
  name: string | null
  openclawVersion: string | null
  createdAt: string
  sig: Uint8Array | null
}): Promise<boolean> {
  if (!commit.sig) {
    throw new Error('No signature')
  }

  const { verifySignature } = await import('@atproto/crypto')
  const { encode: cborEncode } = await import('@ipld/dag-cbor')

  const unsignedCommit = {
    did: commit.did,
    version: commit.version,
    data: commit.data.toString(),
    rev: commit.rev,
    prev: commit.prev?.toString() ?? null,
    message: commit.message,
    name: commit.name,
    openclawVersion: commit.openclawVersion,
    createdAt: commit.createdAt,
  }

  const commitBytes = cborEncode(unsignedCommit)
  return verifySignature(commit.did, commitBytes, commit.sig)
}
