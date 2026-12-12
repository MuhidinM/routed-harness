#!/bin/sh
# Runs inside the pinned Pi container. Gives Pi a writable config dir with our settings
# (no idle cache warming, 6 retries, cache notices), then passes every argument to pi.
set -e
export PI_CODING_AGENT_DIR="${PI_CODING_AGENT_DIR:-/tmp/pi-agent}"
mkdir -p "$PI_CODING_AGENT_DIR"
cp /repo/docker/pi-settings.json "$PI_CODING_AGENT_DIR/settings.json"
cp /repo/docker/pi-models.json "$PI_CODING_AGENT_DIR/models.json"
exec pi "$@"
