#!/bin/sh
set -eu

cleanup() {
  kill "$PMM_OS_PID" "$OPERATIONAL_PID" 2>/dev/null || true
}

trap cleanup EXIT INT TERM

pnpm run dev -- --port 3000 &
PMM_OS_PID=$!

pnpm --dir modules/ai-cost-lab-operational run dev -- --port 3002 &
OPERATIONAL_PID=$!

echo "PMM OS module library: http://localhost:3000"
echo "AI Cost Lab operational MVP: http://localhost:3002"

wait
