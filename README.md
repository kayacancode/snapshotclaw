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

## Quick Start

```bash
# Initialize for your OpenClaw instance
snapshotclaw init

# Create a snapshot before experimenting
snapshotclaw create --name "pre-experiment"

# See what changed
snapshotclaw diff pre-experiment

# Restore if things go wrong
snapshotclaw restore pre-experiment

# Export for backup
snapshotclaw export pre-experiment --out backup.car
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

🚧 **Under active development** — not ready for production use.

## License

MIT
