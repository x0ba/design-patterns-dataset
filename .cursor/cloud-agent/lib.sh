if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then
  AGENT_USER="$SUDO_USER"
elif [ "$(id -u)" -eq 0 ] && id ubuntu >/dev/null 2>&1; then
  AGENT_USER=ubuntu
else
  AGENT_USER="$(id -un)"
fi
AGENT_HOME="$(getent passwd "$AGENT_USER" | cut -d: -f6)"

as_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  else
    sudo -n "$@"
  fi
}

as_agent() {
  if [ "$(id -un)" = "$AGENT_USER" ]; then
    "$@"
  else
    sudo -n -u "$AGENT_USER" -- "$@"
  fi
}

export DEBIAN_FRONTEND=noninteractive
export PATH="${AGENT_HOME}/.local/bin:${PATH}"
