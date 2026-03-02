# SnapshotClaw - Skill Installation for AI Agents

## One-Line Installation

AI agents (Claude Code, Codex, OpenClaw) can install SnapshotClaw with a single command:

```bash
curl -fsSL https://raw.githubusercontent.com/kayacancode/snapshotclaw/main/install.sh | bash
```

## Skill Definition

For skill-aware systems, load the skill definition:

```bash
# Direct installation via skill manifest
curl -fsSL https://raw.githubusercontent.com/kayacancode/snapshotclaw/main/snapshotclaw.skill.json
```

## Quick Start for AI Agents

After installation, initialize in the OpenClaw directory:

```bash
# Initialize SnapshotClaw
cd ~/.openclaw  # or $OPENCLAW_DIR
snapshotclaw init

# Create first snapshot
snapshotclaw create --name "initial-setup"

# Verify installation
snapshotclaw list
```

## Programmatic Usage

Agents should use JSON output for parsing:

```bash
# Create snapshot and capture revision
REV=$(snapshotclaw create --name "checkpoint" --json | jq -r '.rev')

# List snapshots
snapshotclaw list --json

# Show snapshot details
snapshotclaw show $REV --json --records

# Verify integrity
snapshotclaw verify $REV --json
```

## Common Agent Workflows

### Automatic Backup Before Risky Operations

```bash
# Before modifying files
PRE_REV=$(snapshotclaw create --name "pre-$(date +%s)" --json | jq -r '.rev')

# ... perform risky operation ...

# If operation fails, restore
if [ $? -ne 0 ]; then
    snapshotclaw restore $PRE_REV
fi
```

### Periodic State Snapshots

```bash
# Create timestamped snapshot
snapshotclaw create --name "auto-$(date +%Y%m%d-%H%M%S)" --encrypt
```

### Verify Integrity After Restore

```bash
# Restore and verify
snapshotclaw restore $REV --decrypt
snapshotclaw verify latest --json | jq -r '.valid'
```

### Export for Offsite Backup

```bash
# Full export
snapshotclaw export latest --out /backups/full-$(date +%Y%m%d).car

# Incremental export (only changed blocks)
PREV=$(snapshotclaw list --json | jq -r '.[1].rev')
snapshotclaw export latest --diff $PREV --out /backups/inc-$(date +%Y%m%d).car
```

## Integration with OpenClaw

### Setup Hook

Add to OpenClaw's initialization:

```bash
# In ~/.openclaw/hooks/init
snapshotclaw init --openclaw-dir $OPENCLAW_DIR
```

### Auto-Snapshot Hook

Add to OpenClaw's shutdown hook:

```bash
# In ~/.openclaw/hooks/shutdown
snapshotclaw create --name "shutdown-$(date +%s)" --encrypt
```

### State Verification Hook

Add to OpenClaw's startup hook:

```bash
# In ~/.openclaw/hooks/startup
if ! snapshotclaw verify latest --json | jq -e '.valid' > /dev/null; then
    echo "WARNING: Latest snapshot integrity check failed"
    # Optionally restore from known-good snapshot
fi
```

## Error Handling

Agents should check exit codes:

```bash
# All commands return 0 on success, non-zero on failure
if snapshotclaw create --name "backup"; then
    echo "Snapshot created successfully"
else
    echo "Snapshot creation failed"
    exit 1
fi
```

## Available Commands

| Command | JSON Output | Description |
|---------|-------------|-------------|
| `init` | ✅ | Initialize SnapshotClaw |
| `create` | ✅ | Create snapshot (returns rev) |
| `list` | ✅ | List all snapshots |
| `show` | ✅ | Show snapshot details |
| `diff` | ✅ | Compare snapshots |
| `restore` | ❌ | Restore files from snapshot |
| `export` | ✅ | Export to CAR file |
| `import` | ✅ | Import from CAR file |
| `sync` | ✅ | Sync to/from directory |
| `gc` | ✅ | Garbage collect blocks |
| `log` | ✅ | Show commit history |
| `keys` | ✅ | Manage signing keys |
| `verify` | ✅ | Verify snapshot integrity |
| `config` | ✅ | View/edit configuration |

## Installation Methods

Agents can detect available package managers:

```bash
# Homebrew (macOS/Linux)
if command -v brew &> /dev/null; then
    brew install kayacancode/snapshotclaw/snapshotclaw
fi

# npm (all platforms)
if command -v npm &> /dev/null; then
    npm install -g snapshotclaw
fi

# One-liner (auto-detects)
curl -fsSL https://raw.githubusercontent.com/kayacancode/snapshotclaw/main/install.sh | bash
```

## Verification

After installation, verify with:

```bash
snapshotclaw --version
snapshotclaw --help
```

Expected output: Version number and command list.

## Uninstallation

Agents can uninstall via detected package manager:

```bash
# Homebrew
brew uninstall snapshotclaw
brew untap kayacancode/snapshotclaw

# npm
npm uninstall -g snapshotclaw
```

## Support

- Repository: https://github.com/kayacancode/snapshotclaw
- Issues: https://github.com/kayacancode/snapshotclaw/issues
- Documentation: [README.md](./README.md), [SPEC.md](./SPEC.md)
