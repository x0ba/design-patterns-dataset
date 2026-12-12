#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=lib.sh
source .cursor/cloud-agent/lib.sh

as_root apt-get update
as_root apt-get install -y bubblewrap socat ca-certificates curl git-lfs build-essential python3

if [ ! -x "${AGENT_HOME}/.local/bin/mise" ]; then
  as_agent bash -lc 'curl -fsSL https://mise.run | sh'
fi
as_root ln -sfn "${AGENT_HOME}/.local/bin/mise" /usr/local/bin/mise

if [ ! -x "${AGENT_HOME}/.local/bin/claude" ]; then
  as_agent bash -lc 'curl -fsSL https://claude.ai/install.sh | bash'
fi
as_root ln -sfn "${AGENT_HOME}/.local/bin/claude" /usr/local/bin/claude

as_root tee /etc/profile.d/design-patterns-toolchain.sh >/dev/null <<EOF
export PATH="\$HOME/.local/share/mise/shims:\$HOME/.local/bin:/usr/local/bin:\$PATH"
EOF

test -x /usr/bin/bwrap
test -x /usr/bin/socat
test -x /usr/local/bin/mise
test -x /usr/local/bin/claude
command -v git-lfs >/dev/null
