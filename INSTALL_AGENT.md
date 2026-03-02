# SnapshotClaw - AI Agent Installation

## Install Now

```bash
curl -fsSL https://raw.githubusercontent.com/kayacancode/snapshotclaw/main/install.sh | bash
```

## What Gets Installed

- **Command**: `snapshotclaw`
- **Runtime**: Node.js 18+ (via npm) or system binary (via Homebrew)
- **Location**: Global CLI tool, available in `$PATH`

## Verify Installation

```bash
snapshotclaw --version
```

Expected: Version number (e.g., `0.1.0`)

## Quick Start

```bash
# Initialize in OpenClaw directory
cd ~/.openclaw
snapshotclaw init

# Create first snapshot
snapshotclaw create --name "initial-setup"

# List snapshots
snapshotclaw list
```

## Next Steps

- **Full documentation**: [README.md](./README.md)
- **Agent integration guide**: [SKILL.md](./SKILL.md)
- **Architecture details**: [SPEC.md](./SPEC.md)
- **Skill definition**: [snapshotclaw.skill.json](./snapshotclaw.skill.json)

## Quick Reference

```bash
# Core commands for agents
snapshotclaw create --name "checkpoint" --json    # Create snapshot (returns rev)
snapshotclaw list --json                          # List all snapshots
snapshotclaw verify latest --json                 # Verify integrity
snapshotclaw restore <rev>                        # Restore from snapshot
```

## Installation Methods

The one-liner auto-detects your system and uses:
1. **Homebrew** (if available) - preferred
2. **npm** (if available) - fallback
3. **Error** (if neither available) - install Homebrew or Node.js

## Uninstall

```bash
# Via Homebrew
brew uninstall snapshotclaw && brew untap kayacancode/snapshotclaw

# Via npm
npm uninstall -g snapshotclaw
```

---

**Repository**: https://github.com/kayacancode/snapshotclaw
