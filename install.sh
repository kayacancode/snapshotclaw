#!/bin/bash
# SnapshotClaw installer - one-liner: curl -fsSL https://raw.githubusercontent.com/kayacancode/snapshotclaw/main/install.sh | bash

set -e

echo "Installing SnapshotClaw..."

# Check for Homebrew (preferred)
if command -v brew &> /dev/null; then
    echo "Using Homebrew..."
    brew tap kayacancode/snapshotclaw 2>/dev/null || true
    brew install snapshotclaw
    echo "Done! Run 'snapshotclaw --help' to get started."
    exit 0
fi

# Fallback to npm
if command -v npm &> /dev/null; then
    echo "Using npm..."
    npm install -g snapshotclaw
    echo "Done! Run 'snapshotclaw --help' to get started."
    exit 0
fi

# Neither available
echo "Error: Neither Homebrew nor npm found."
echo ""
echo "Install one of:"
echo "  - Homebrew: https://brew.sh"
echo "  - Node.js:  https://nodejs.org"
exit 1
