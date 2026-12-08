#!/usr/bin/env bash
# Start the local stack, rebuild it from ../supabase/migrations, run the pgTAP tests, then the server tests.
# Everything is shown on screen and also saved to logs/test-full-<timestamp>.log.
set -o pipefail
cd "$(dirname "$0")/.."

if ! docker info >/dev/null 2>&1; then
  cat >&2 <<'EOF'
Docker is installed, but the Docker daemon is unavailable on the active Docker context.
On macOS, select Docker Desktop's context, then retry:
  docker context use desktop-linux
  docker desktop start
  npm run test:full
EOF
  exit 1
fi

mkdir -p logs
log="logs/test-full-$(date +%Y%m%d-%H%M%S).log"
ln -sf "$(basename "$log")" logs/test-full-latest.log
echo "Logging to server/$log"

{
  npm run db:start &&
  npm run db:reset &&
  npm run test:db &&
  npm test && 
  supabase test db
} 2>&1 | tee "$log"
status=$?

echo
echo "Exit code $status. Full log: server/$log (also server/logs/test-full-latest.log)"
exit $status
