#!/bin/sh
# Runs a test file that imports plugin/src/index.ts inside the pinned Pi container.
# index.ts needs typebox, which ships with Pi; Node resolves packages from the file's own tree,
# so the repo is copied to /tmp/t and Pi's node_modules is linked next to it. Nothing is written to /repo.
#   docker run --rm -v "${PWD}:/repo:ro" --entrypoint sh routed-harness/pi:1.8.0 /repo/scripts/test-in-container.sh tests/context.ts
set -e
T=/tmp/t
rm -rf "$T" && mkdir -p "$T"
cp -r /repo/plugin /repo/policy /repo/tests "$T"/
ln -s /usr/local/lib/node_modules/@earendil-works/pi-coding-agent/node_modules "$T/node_modules"
cd "$T"
exec node --experimental-strip-types --no-warnings "$T/$1"
