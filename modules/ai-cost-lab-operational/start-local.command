#!/bin/zsh
set -e

PROJECT_DIR="${0:A:h}"
LOCAL_NODE_DIR="$PROJECT_DIR/.local-runtime/node-v24.14.0-darwin-arm64/bin"

if [[ -x "$LOCAL_NODE_DIR/node" ]]; then
  export PATH="$LOCAL_NODE_DIR:$PATH"
elif ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22.13 or later is required. Install Node.js, or restore the .local-runtime folder."
  read "?Press Return to close."
  exit 1
fi

cd "$PROJECT_DIR"

if [[ ! -f .env.local ]]; then
  cp .env.example .env.local
fi

if [[ ! -d node_modules ]]; then
  npm ci --ignore-scripts --no-audit --no-fund
fi

if [[ ! -d .wrangler/state/v3/d1 ]]; then
  npm run db:setup:local
fi

echo "AI Cost Lab will be available at http://localhost:3000"
exec npm run dev
