# SnapshotClaw 📸🦞

Content-addressed versioning for AI agent state. Inspired by [AT Protocol's personal data repositories](https://atproto.com/specs/repository).

> Your agent's memory deserves version control.

## What is this?

SnapshotClaw gives every OpenClaw instance a signed, Merkle-tree-backed repository of its entire state. Think "signed Git repo" but purpose-built for AI agent state — config, memory, skills, cron jobs, sessions, credentials.

### How it works

- Every file becomes a **content-addressed record** (identified by its SHA-256 hash)
- Records are organized in a **Merkle Search Tree** (same MST spec as AT Protocol)
- Each snapshot is a **signed commit** pointing to the tree root
- Export/sync via **CAR files** — portable, self-contained, efficient diffs
- Secrets are **encrypted before hashing** — safe at rest, safe in transit

### Why not just Git + tar?

| Feature | Git + tar | SnapshotClaw |
|---------|-----------|-------------|
| Dedup across snapshots | ❌ Full copy each time | ✅ Content-addressed, stored once |
| Efficient sync | ❌ Full archive transfer | ✅ Only changed blocks |
| Cryptographic integrity | ⚠️ Optional GPG | ✅ Every commit signed |
| Secrets handling | ❌ Manual gitcrypt | ✅ Built-in AES-256-GCM |
| AI agent state aware | ❌ Generic files | ✅ Typed collections |
| Single-file portable export | ❌ | ✅ CAR files |

## Installation

**For AI Agents (Claude Code, Codex, OpenClaw):**
```bash
# One-liner skill installation
curl -fsSL https://raw.githubusercontent.com/kayacancode/snapshotclaw/main/install.sh | bash

# Or load skill definition
# See SKILL.md for programmatic usage
```

**For Humans:**

One-liner (recommended):
```bash
curl -fsSL https://raw.githubusercontent.com/kayacancode/snapshotclaw/main/install.sh | bash
```

Homebrew:
```bash
brew install kayacancode/snapshotclaw/snapshotclaw
```

npm:
```bash
npm install -g snapshotclaw
```

## Getting Started

### 1. Initialize SnapshotClaw

```bash
# Initialize in your OpenClaw directory
cd ~/.openclaw
snapshotclaw init

# Or specify a custom directory
snapshotclaw init --openclaw-dir /path/to/openclaw
```

This creates a `.snapshotclaw/` directory with your signing keys and block store.

### 2. Create Your First Snapshot

```bash
# Create a named snapshot
snapshotclaw create --name "initial-setup"

# Create with encryption for sensitive files
snapshotclaw create --name "with-secrets" --encrypt
```

### 3. View Your Snapshots

```bash
# List all snapshots
snapshotclaw list

# Show details of a specific snapshot
snapshotclaw show initial-setup

# Show with full record manifest
snapshotclaw show initial-setup --records
```

### 4. Compare Changes

```bash
# Compare a snapshot to current state
snapshotclaw diff initial-setup

# Compare two snapshots
snapshotclaw diff initial-setup with-secrets
```

### 5. Restore a Snapshot

```bash
# Restore to a previous state
snapshotclaw restore initial-setup

# Restore with decryption
snapshotclaw restore with-secrets --decrypt
```

## Commands Reference

| Command | Description |
|---------|-------------|
| `init` | Initialize SnapshotClaw for an OpenClaw instance |
| `create` | Create a new snapshot |
| `list` | List all snapshots |
| `show <rev>` | Show snapshot details |
| `diff <a> [b]` | Compare two snapshots |
| `restore <rev>` | Restore files from a snapshot |
| `export <rev>` | Export snapshot to CAR file |
| `import <file>` | Import snapshot from CAR file |
| `sync <path>` | Sync snapshots to/from a directory |
| `gc` | Garbage collect unreferenced blocks |
| `log` | Show commit history |
| `keys` | Manage signing keys |
| `verify <rev>` | Verify snapshot integrity and signature |
| `config` | View/edit configuration |

## Common Workflows

### Backup Before Experimenting

```bash
# Save current state
snapshotclaw create --name "pre-experiment"

# ... try something risky ...

# Oops, restore if needed
snapshotclaw restore pre-experiment
```

### Export for Offsite Backup

```bash
# Full export
snapshotclaw export latest --out backup.car

# Incremental export (only blocks since previous snapshot)
snapshotclaw export latest --diff pre-experiment --out incremental.car
```

### Sync to External Drive

```bash
# Push snapshots to backup drive
snapshotclaw sync /Volumes/Backup/openclaw --push

# Pull snapshots from backup
snapshotclaw sync /Volumes/Backup/openclaw --pull
```

### Verify Integrity

```bash
# Check signature and block integrity
snapshotclaw verify latest

# Verify all snapshots
snapshotclaw list --json | jq -r '.[].rev' | xargs -I {} snapshotclaw verify {}
```

### View Commit History

```bash
# Show recent commits
snapshotclaw log

# Show with more detail
snapshotclaw log --verbose
```

### Key Management

```bash
# Show your signing public key
snapshotclaw keys show

# Export keys for backup
snapshotclaw keys export --out keys-backup.json

# Rotate to a new key
snapshotclaw keys rotate
```

## For AI Agents

**See [SKILL.md](./SKILL.md) for complete AI agent integration guide.**

Quick example - programmatic usage with JSON output:

```bash
# Install via one-liner
curl -fsSL https://raw.githubusercontent.com/kayacancode/snapshotclaw/main/install.sh | bash

# Create snapshot and capture the revision
REV=$(snapshotclaw create --name "checkpoint" --json | jq -r '.rev')

# Later, restore if needed
snapshotclaw restore $REV

# Verify integrity
snapshotclaw verify $REV --json | jq -r '.valid'
```

## Architecture

See [SPEC.md](./SPEC.md) for the full architecture specification.

```
┌─────────────────┐
│  Signed Commit   │  ← Ed25519 signature, rev, prev, metadata
└────────┬────────┘
         ↓
┌─────────────────┐
│   MST Root       │  ← Merkle Search Tree (AT Proto compatible)
└────────┬────────┘
         ↓
┌─────────────────┐
│   MST Nodes      │  ← Content-addressed tree nodes
└────────┬────────┘
         ↓
┌─────────────────┐
│   Records        │  ← CBOR-encoded state files (encrypted if sensitive)
└─────────────────┘
```

## Project Status

✅ **MVP Complete** — ready for use with OpenClaw.

## License

MIT
