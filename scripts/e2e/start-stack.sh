#!/usr/bin/env bash
# Starts grbl-simulator + socat PTY bridge + cncjs (port 8100) with a throwaway config.
# Runs in the foreground; Ctrl-C stops and cleans up everything.
# Set E2E_VERBOSE=1 to see child process output.
cd "$(dirname "$0")/../.." && exec node scripts/e2e/stack.js "$@"
