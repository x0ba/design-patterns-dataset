#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
# The image PATH leads with nvm's Node 22. Shims are the pinned toolchain.
export PATH="${HOME}/.local/share/mise/shims:/usr/local/bin:${PATH}"

need() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "missing: $1" >&2
    exit 1
  fi
  echo "$1: $(command -v "$1")"
}

test -x /usr/bin/bwrap
echo "bwrap: $(/usr/bin/bwrap --version)"
need socat
need mise
need claude
need git-lfs
need node
need pnpm

echo "node: $(node -v)"
echo "pnpm: $(pnpm -v)"
echo "mise: $(mise --version)"
echo "claude: $(claude --version)"
echo "git-lfs: $(git lfs version)"

node_major="$(node -v | sed 's/^v//' | cut -d. -f1)"
if [ "$node_major" != 26 ]; then
  echo "node is $(node -v), mise.toml pins 26" >&2
  exit 1
fi

case "$(pnpm -v)" in
  12.9.0|12.28.0) ;;
  *)
    echo "pnpm is $(pnpm -v); repo pins 12.9.0 (package.json) and 12.28.0 (mise.toml)" >&2
    exit 1
    ;;
esac

node --input-type=module -e '
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bwrapArgs } from "./src/repos/sandbox.ts";
const d = fs.mkdtempSync(path.join(os.tmpdir(), "bwrap-check-"));
const r = spawnSync("/usr/bin/bwrap", [...bwrapArgs([d], d), "--", "true"], { stdio: "inherit" });
fs.rmSync(d, { recursive: true, force: true });
if (r.status !== 0) process.exit(r.status ?? 1);
'
echo "bwrap namespace: ok"

node --input-type=module -e "import { chromium } from 'playwright'; const b = await chromium.launch(); await b.close();"
echo "playwright chromium: ok"
