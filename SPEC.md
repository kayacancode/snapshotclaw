# SnapshotClaw — Architecture Specification

**Version:** 0.1.0-draft  
**Author:** Kaya Jones / KayaCan  
**Date:** 2026-02-21  
**Status:** Draft  
**License:** MIT  

---

## 1. Overview

SnapshotClaw is a content-addressed versioning system for AI agent state, inspired by AT Protocol's personal data repositories. It gives every OpenClaw instance a signed, Merkle-tree-backed repository of its entire state — config, memory, skills, cron jobs, sessions, and workspace files.

**Core thesis:** AI agents accumulate state that is as valuable as source code. That state deserves the same integrity guarantees as a Git repo: content-addressed, cryptographically signed, efficiently diffable, and portable.

### What AT Proto's DAG Does

Each AT Proto user has a personal data repo:
- It's a **Merkle Search Tree** (content-addressed, deterministic)
- Each **commit** signs the new root CID
- Records are versioned — any mutation produces a new root hash
- Sync works via **CAR blocks** + diffs (only transfer what changed)
- Think: "signed Git repo per user"

### What SnapshotClaw Does

Each OpenClaw instance has a state repo:
- It's a **Merkle Search Tree** mapping paths → content hashes
- Each **snapshot** is a signed commit pointing to the tree root
- State changes produce new root hashes — full audit trail
- Sync/export via **CAR files** — portable, self-contained
- Restore = checkout a commit, verify the tree, hydrate files

---

## 2. Design Principles

1. **Content-addressed everything** — Every piece of state is identified by its hash (CID). Identical content shares the same CID across snapshots. This gives dedup for free.

2. **Deterministic tree structure** — Given the same set of key/value pairs, the MST produces the exact same root hash on any machine. No ambiguity.

3. **Signed commits** — Every snapshot is cryptographically signed by the instance's key. You can verify that a snapshot was created by a specific agent and hasn't been tampered with.

4. **Efficient diffs** — Comparing two snapshots = walking two Merkle trees and collecting divergent subtrees. Only changed blocks need to transfer during sync.

5. **Portable exports** — CAR (Content ARchive) files are self-contained. You can email a CAR file, put it on a USB drive, or push it to S3. The entire snapshot is one file.

6. **Secrets-aware** — API keys, tokens, and credentials are encrypted before being stored as records. The Merkle tree contains encrypted blobs, not plaintext secrets.

---

## 3. Data Model

### 3.1 Record Types (Collections)

Borrowing AT Proto's `<collection>/<record-key>` path structure, SnapshotClaw organizes state into collections:

```
config/gateway          → openclaw.json
config/agent            → clawdbot.json  
config/env              → .env (encrypted)
credentials/<name>      → OAuth tokens, channel auth (encrypted)
identity/device         → device identity + signing keys (encrypted)
cron/jobs               → cron/jobs.json
cron/runs/<id>          → individual run records
sessions/<agent>/<id>   → conversation session (.jsonl)
memory/local/<path>     → workspace memory files (memory/*.md)
memory/sqlite           → memory/main.sqlite (chunked)
skills/<name>/manifest  → skill metadata
skills/<name>/files/<p> → skill file contents
workspace/<path>        → workspace files (SOUL.md, TOOLS.md, scripts/*, etc.)
agents/<id>/config      → per-agent configuration
agents/<id>/state       → per-agent session state
devices/<id>            → paired device registry entries
blobs/<cid>             → large binary objects (sqlite, media)
```

### 3.2 Record Structure

Each record is a CBOR-encoded object:

```cbor
{
  "path": "config/gateway",           // collection/record-key
  "cid": "bafy...",                    // CID of the content
  "content": <bytes>,                  // raw file content (or encrypted blob)
  "meta": {
    "size": 4096,                      // bytes
    "mtime": "2026-02-21T15:00:00Z",  // last modified
    "mode": 0o644,                     // file permissions
    "encrypted": false,                // whether content is encrypted
    "encoding": "utf-8" | "binary",   // content encoding
    "checksum": "sha256:abc123..."     // content verification
  }
}
```

### 3.3 Sensitive Records

Records in these collections are always encrypted before tree insertion:

- `config/env` — API keys, tokens
- `credentials/*` — OAuth, channel auth
- `identity/*` — signing keys, device identity

Encryption: **AES-256-GCM** with a key derived from a user-provided passphrase (via Argon2id KDF). The encryption key is never stored in the repo.

```cbor
{
  "path": "config/env",
  "cid": "bafy...",
  "content": <encrypted_bytes>,
  "meta": {
    "encrypted": true,
    "cipher": "aes-256-gcm",
    "kdf": "argon2id",
    "salt": <bytes>,
    "nonce": <bytes>
  }
}
```

---

## 4. Merkle Search Tree (MST)

### 4.1 Structure

Identical to AT Proto's MST spec:

- **Keys**: Record paths as UTF-8 byte arrays (e.g., `config/gateway`)
- **Values**: CID links to record data (CBOR objects)
- **Hash**: SHA-256
- **Depth**: Count leading zero bits in SHA-256(key), divide by 2, round down
- **Fanout**: 4 (2-bit chunks)

The tree is **deterministic** — the same set of records always produces the same root CID.

### 4.2 Node Schema (CBOR)

```
MST Node {
  l: CID | null,          // left subtree link
  e: [TreeEntry],          // ordered entries
}

TreeEntry {
  p: int,                  // prefix bytes shared with previous entry
  k: bytes,                // key suffix (after prefix elision)
  v: CID,                  // link to record data
  t: CID | null            // right subtree link
}
```

### 4.3 Key Depth Examples

```
"config/gateway"           → SHA-256 → depth 0
"workspace/SOUL.md"        → SHA-256 → depth 1
"sessions/main/abc123"     → SHA-256 → depth 2
"memory/local/2026-02-21"  → SHA-256 → depth 0
```

(Actual depths depend on SHA-256 output — these are illustrative)

---

## 5. Commit Objects

Each snapshot produces a signed commit:

```cbor
Commit {
  did: string,             // instance identifier (e.g., "did:key:z6Mk...")
  version: 1,              // SnapshotClaw repo format version
  data: CID,               // pointer to MST root
  rev: string,             // monotonic revision (TID format, timestamp-based)
  prev: CID | null,        // link to previous commit (forms chain)
  message: string,         // human-readable snapshot description
  openclaw_version: string, // e.g., "2026.2.15"
  sig: bytes               // Ed25519 signature of unsigned commit
}
```

### 5.1 Signing Process

1. Populate all fields except `sig`
2. Serialize as canonical CBOR (dag-cbor)
3. SHA-256 hash the serialized bytes
4. Sign the hash with the instance's Ed25519 signing key
5. Store signature as raw bytes in `sig` field

### 5.2 Instance Identity

Each OpenClaw instance generates an Ed25519 keypair on first run of SnapshotClaw:

```
~/.snapshotclaw/
  identity.json          // { did, publicKey, createdAt }
  signing.key            // Ed25519 private key (encrypted at rest)
```

The `did` is a `did:key` identifier derived from the public key, following the did:key spec.

### 5.3 Commit Chain

Commits form a linked list via `prev`:

```
Commit C (latest)
  prev → Commit B
    prev → Commit A
      prev → null (initial snapshot)
```

This provides a full audit trail. You can walk back through history to any previous state.

---

## 6. Storage Layer

### 6.1 Block Store

All content-addressed blocks (MST nodes, records, commits) are stored in a local block store:

```
~/.snapshotclaw/
  blocks/                  // CID-addressed block storage
    ba/fy/bafy2bza...     // sharded by CID prefix
  commits/                 // commit chain
    latest                 // symlink to current commit CID
    <rev>.car              // optional: archived CAR per commit
  identity.json
  signing.key
  config.json              // SnapshotClaw configuration
```

Block store format: each block is stored as a raw file named by its CID. Sharding by first 4 chars of CID prevents directory bloat.

### 6.2 CID Format

Following AT Proto's "blessed" CID format:
- **Hash**: SHA-256 (32 bytes)
- **Codec**: dag-cbor (0x71) for commits and MST nodes, raw (0x55) for record content
- **Version**: CIDv1
- **Base encoding**: base32lower for filenames, base58btc for display

### 6.3 Garbage Collection

After a configurable number of snapshots (`maxSnapshots`, default 50), old blocks that are not referenced by any retained commit can be garbage collected:

```
snapshotclaw gc [--dry-run] [--keep <n>]
```

GC walks all retained commit trees, marks referenced blocks, and deletes unreferenced ones.

---

## 7. CAR Export/Import

### 7.1 Export

A snapshot can be exported as a single CAR (Content ARchive) file:

```
snapshotclaw export <rev|name> --out snapshot.car
```

The CAR file contains:
1. The commit object (as root)
2. All MST nodes reachable from the commit's `data` CID
3. All record objects (leaf values)
4. Header specifying the root CID

CAR files are self-contained — they can be restored on any machine without access to the original block store.

### 7.2 Diff Export

For efficient sync, export only the blocks that differ between two commits:

```
snapshotclaw export --diff <old-rev> <new-rev> --out diff.car
```

This walks both MST trees, collects blocks present in `new-rev` but absent in `old-rev`, and packages them as a CAR file. Dramatically smaller than full exports.

### 7.3 Import

```
snapshotclaw import snapshot.car [--verify] [--restore]
```

1. Parse CAR file, extract root CID and blocks
2. Verify commit signature against the embedded DID
3. Verify MST integrity (all CID links resolve, tree structure valid)
4. Store blocks in local block store
5. If `--restore`: hydrate files from the imported commit

---

## 8. Snapshot Lifecycle

### 8.1 Create

```
snapshotclaw create [--name "pre-experiment"] [--message "before updating OpenClaw"]
```

Process:
1. **Stop gateway** (optional, `--live` to skip — uses SQLite hot backup for DB files)
2. **Scan state directories** — walk `~/.openclaw/` and `~/clawd/` (configurable)
3. **Build records** — for each file, create a CBOR record with content + metadata
4. **Encrypt sensitive records** — apply AES-256-GCM to credential/env/identity collections
5. **Compute CIDs** — SHA-256 hash each record's serialized CBOR
6. **Build MST** — insert all path→CID pairs into a fresh Merkle Search Tree
7. **Create commit** — populate commit object with MST root, prev commit, rev, metadata
8. **Sign commit** — Ed25519 sign the unsigned commit
9. **Store blocks** — write all new blocks (records, MST nodes, commit) to block store
10. **Update latest** — point `commits/latest` to new commit CID
11. **Restart gateway** (if stopped)

**Dedup**: If a file hasn't changed since the last snapshot, its record CID is identical. The MST node containing it may also be identical. Only genuinely new/changed blocks are written.

### 8.2 List

```
snapshotclaw list [--verbose]
```

Output:
```
REV              NAME              DATE                   SIZE     OPENCLAW
3lq5a7kx2ek2q    pre-experiment    2026-02-21 15:00:00    142 MB   2026.2.15
3lq4b8jy1dj1p    daily-auto        2026-02-20 23:00:00    141 MB   2026.2.15
3lq3c9iz0ci0o    initial           2026-02-19 10:00:00    138 MB   2026.2.15
```

### 8.3 Diff

```
snapshotclaw diff <rev-a> [<rev-b>]  # default rev-b = latest
```

Walks both MST trees and reports:
- **Added**: paths present in rev-b but not rev-a
- **Removed**: paths present in rev-a but not rev-b
- **Modified**: paths present in both but with different CIDs
- **Unchanged**: count of paths with identical CIDs

```
+ workspace/scripts/new-script.sh        (2.1 KB)
~ config/gateway                          (4.0 KB → 4.2 KB)
~ cron/jobs                               (1.8 KB → 2.1 KB)
- workspace/old-file.md                   (856 B)

3 modified, 1 added, 1 removed, 847 unchanged
```

### 8.4 Restore

```
snapshotclaw restore <rev|name> [--dry-run] [--skip-secrets] [--skip-channels]
```

Process:
1. **Verify commit** — check signature, validate MST integrity
2. **Dry-run** (if requested) — show what would change without applying
3. **Stop gateway**
4. **Backup current state** — create an automatic "pre-restore" snapshot
5. **Diff current vs target** — determine files to add/modify/remove
6. **Hydrate files** — decrypt sensitive records (prompts for passphrase), write files to disk
7. **Run `openclaw doctor`** — apply any config migrations
8. **Restart gateway**
9. **Post-restore checklist** — print warnings about channel re-auth, Honcho divergence, device re-pairing

### 8.5 Sync

```
snapshotclaw sync <target> [--push | --pull]
```

Where `<target>` is:
- A local path (`/mnt/backup/snapshotclaw/`)
- An S3-compatible URL (`s3://my-bucket/snapshotclaw/`)
- A remote SnapshotClaw instance (`ssh://user@host/~/.snapshotclaw/`)

Sync uses diff-based CAR export under the hood — only blocks not present on the target are transferred.

---

## 9. Configuration

```json
// ~/.snapshotclaw/config.json
{
  "version": 1,
  "instance": {
    "did": "did:key:z6MkhaXgBZD...",
    "name": "kaya-macbook"
  },
  "paths": {
    "stateDir": "~/.openclaw",
    "workspace": "~/clawd",
    "blockStore": "~/.snapshotclaw/blocks",
    "commitsDir": "~/.snapshotclaw/commits"
  },
  "collections": {
    "config": {
      "include": ["openclaw.json", "clawdbot.json", ".env"],
      "sensitive": [".env"]
    },
    "credentials": {
      "include": ["credentials/**"],
      "sensitive": true
    },
    "identity": {
      "include": ["identity/**"],
      "sensitive": true
    },
    "cron": {
      "include": ["cron/jobs.json", "cron/runs/**"]
    },
    "sessions": {
      "include": ["agents/*/sessions/**"],
      "maxAge": "30d"
    },
    "memory": {
      "include": ["memory/**"]
    },
    "workspace": {
      "include": ["**"],
      "exclude": ["node_modules/**", ".git/**", "*.sqlite-wal", "*.tmp"]
    }
  },
  "encryption": {
    "cipher": "aes-256-gcm",
    "kdf": "argon2id",
    "kdfParams": {
      "memory": 65536,
      "iterations": 3,
      "parallelism": 4
    }
  },
  "retention": {
    "maxSnapshots": 50,
    "autoGC": true
  },
  "sync": {
    "targets": [],
    "autoSync": false
  },
  "hooks": {
    "preSnapshot": null,
    "postSnapshot": null,
    "preRestore": null,
    "postRestore": "openclaw doctor"
  }
}
```

---

## 10. CLI Reference

```
snapshotclaw — Content-addressed versioning for AI agent state

COMMANDS:
  init                           Initialize SnapshotClaw for this OpenClaw instance
  create [--name] [--message]    Create a new snapshot
  list [--verbose] [--json]      List all snapshots
  show <rev>                     Show snapshot details + manifest
  diff <rev-a> [<rev-b>]         Compare two snapshots
  restore <rev> [--dry-run]      Restore state from a snapshot
  export <rev> [--out] [--diff]  Export snapshot as CAR file
  import <file.car> [--restore]  Import a CAR file
  sync <target> [--push|--pull]  Sync with remote storage
  gc [--dry-run] [--keep <n>]    Garbage collect unreferenced blocks
  verify <rev>                   Verify snapshot integrity + signature
  log [--limit <n>]              Show commit history
  keys [rotate|show|export]      Manage signing keys
  config [get|set|edit]          Manage SnapshotClaw configuration

FLAGS (global):
  --openclaw-dir <path>          Override OpenClaw state directory
  --workspace <path>             Override workspace directory
  --store <path>                 Override block store location
  --verbose                      Verbose output
  --json                         JSON output
```

---

## 11. Integration Points

### 11.1 OpenClaw Hooks

SnapshotClaw can register as a pre/post hook for OpenClaw operations:

- **Pre-update**: Automatic snapshot before `openclaw update`
- **Pre-config-change**: Snapshot before `openclaw config apply`
- **Post-doctor**: Verify state integrity after `openclaw doctor` runs

### 11.2 Cron Integration

Auto-snapshot via OpenClaw cron:

```json
{
  "name": "Nightly Snapshot",
  "schedule": { "kind": "cron", "expr": "0 23 * * *", "tz": "America/Chicago" },
  "payload": { "kind": "agentTurn", "message": "Run: snapshotclaw create --name daily-auto" }
}
```

### 11.3 Future: Honcho Memory Export

When/if Honcho adds a memory export API, SnapshotClaw should include it as an additional collection:

```
honcho/observations/<id>    → exported observation records
honcho/profile              → user profile snapshot
honcho/metadata             → export timestamp, cursor for incremental
```

This would make snapshots truly complete — local + cloud state in one commit.

---

## 12. Implementation Plan

### Phase 1: Core (MVP)
- [ ] Block store (CID-addressed file storage)
- [ ] Record creation (file → CBOR record → CID)
- [ ] MST implementation (insert, lookup, walk, root hash)
- [ ] Commit objects (create, sign, verify)
- [ ] `init`, `create`, `list`, `show`, `diff` commands
- [ ] Basic restore (hydrate files from commit)

### Phase 2: Export/Import
- [ ] CAR file generation (full snapshot)
- [ ] CAR file parsing + import
- [ ] Diff-based CAR export
- [ ] `export`, `import` commands

### Phase 3: Security
- [ ] Ed25519 keypair generation + management
- [ ] Commit signing + verification
- [ ] Sensitive record encryption (AES-256-GCM + Argon2id)
- [ ] `keys`, `verify` commands

### Phase 4: Sync + Polish
- [ ] Local directory sync
- [ ] S3-compatible sync
- [ ] SSH remote sync
- [ ] Garbage collection
- [ ] OpenClaw hook integration
- [ ] Auto-snapshot on update

### Language & Dependencies

**Language:** TypeScript (Node.js) — matches OpenClaw ecosystem

**Key dependencies:**
- `@ipld/dag-cbor` — CBOR encoding (AT Proto compatible)
- `multiformats` — CID generation, multicodec, multibase
- `@noble/ed25519` — Ed25519 signing
- `@noble/hashes` — SHA-256
- `@ipld/car` — CAR file read/write
- `commander` — CLI framework

---

## 13. Comparison

| Feature | Git | AT Proto Repo | SnapshotClaw |
|---------|-----|---------------|-------------|
| Content-addressed | ✅ | ✅ | ✅ |
| Signed commits | ✅ (GPG optional) | ✅ (required) | ✅ (required) |
| Merkle tree | ✅ (custom) | ✅ (MST) | ✅ (MST, AT Proto compatible) |
| Efficient diff | ✅ | ✅ | ✅ |
| CAR export | ❌ | ✅ | ✅ |
| Secrets handling | ❌ (gitcrypt addon) | ❌ (public data) | ✅ (built-in encryption) |
| AI agent state aware | ❌ | ❌ | ✅ |
| Deterministic structure | ❌ (history-dependent) | ✅ | ✅ |
| Portable single-file export | ❌ (bundle) | ✅ (CAR) | ✅ (CAR) |

---

## 14. Security Considerations

1. **Encrypted secrets at rest** — credentials/env/identity collections use AES-256-GCM. Passphrase never stored.
2. **Signed commits** — Ed25519 signatures prevent tampering. Verify before restore.
3. **Key rotation** — `snapshotclaw keys rotate` generates new keypair, re-signs latest commit.
4. **CAR file integrity** — all CID links verified on import. Corrupt/tampered blocks rejected.
5. **No plaintext secrets in block store** — sensitive records encrypted before CID computation. The CID is of the encrypted blob, not the plaintext.
6. **Passphrase-gated restore** — restoring encrypted records requires the passphrase. Lost passphrase = lost secrets (but OpenClaw config structure is known, so manual recreation is possible).

---

## 15. Open Questions

1. **SQLite handling** — Should we snapshot SQLite files as single blobs, or decompose into logical records? Single blob is simpler but less efficient for dedup. AT Proto uses per-record storage which sidesteps this.

2. **Large file chunking** — Files over a threshold (e.g., 1 MB) could be chunked into fixed-size blocks for better dedup. Worth the complexity?

3. **Workspace scope** — Should SnapshotClaw snapshot the entire workspace or just OpenClaw-managed files? Full workspace could be huge (node_modules, etc.). Need sensible defaults + exclude patterns.

4. **Multi-agent repos** — Should each agent get its own repo (separate MST + commits), or one repo per instance? Single repo is simpler; multi-repo allows per-agent sync/restore.

5. **AT Proto compatibility** — How compatible should we be with actual AT Proto tooling? Using the same MST spec means we could theoretically use AT Proto libraries for tree operations. Worth pursuing or unnecessary constraint?

6. **Streaming snapshots** — For large instances, can we stream the MST construction instead of loading everything into memory?

---

*SnapshotClaw: because your agent's memory deserves version control.*
