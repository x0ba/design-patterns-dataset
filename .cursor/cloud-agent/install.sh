#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=lib.sh
source .cursor/cloud-agent/lib.sh

# mise refuses an untrusted mise.toml in a non-interactive shell.
as_agent bash -lc "cd '$PWD' && mise trust --yes && mise install"

NODE_BIN="$(as_agent bash -lc "cd '$PWD' && mise which node")"
PNPM_BIN="$(as_agent bash -lc "cd '$PWD' && mise which pnpm")"
as_root ln -sfn "$NODE_BIN" /usr/local/bin/node
as_root ln -sfn "$PNPM_BIN" /usr/local/bin/pnpm

# nvm's Node 22 is already on the image PATH and its bashrc snippet runs after
# /etc/profile.d. Prepend mise shims at the end of the agent bashrc so login
# shells resolve mise.toml's node and pnpm.
BASHRC="${AGENT_HOME}/.bashrc"
MARK='# design-patterns-toolchain'
if ! as_agent grep -q "$MARK" "$BASHRC" 2>/dev/null; then
  as_agent tee -a "$BASHRC" >/dev/null <<EOF

$MARK
export PATH="\$HOME/.local/share/mise/shims:\$PATH"
EOF
fi

# mise.toml and package.json pin the same pnpm version (verified by test/toolchain-pins.test.ts).
as_agent bash -lc "cd '$PWD' && pnpm install --frozen-lockfile"
as_agent bash -lc "cd '$PWD' && pnpm exec playwright install --with-deps chromium"
as_agent bash -lc "cd '$PWD' && git lfs install"

as_agent bash -lc "cd '$PWD' && bash .cursor/cloud-agent/check-toolchain.sh"
