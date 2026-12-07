#!/usr/bin/env bash
# One-shot verification for the whole monorepo. Safe to re-run.
# Prints one PASS/FAIL line per step; full output of failed steps goes to .verify-logs/.
set -uo pipefail
cd "$(dirname "$0")/.."
LOGS=.verify-logs
rm -rf "$LOGS" && mkdir -p "$LOGS"
FAILED=0

step() {
  local name="$1"; shift
  local log="$LOGS/${name// /-}.log"
  if "$@" >"$log" 2>&1; then
    printf 'PASS  %s\n' "$name"
  else
    printf 'FAIL  %s  (see %s)\n' "$name" "$log"
    tail -n 30 "$log" | sed 's/^/      /'
    FAILED=1
  fi
}

pack_check() {
  local out
  out=$(cd packages/markdown-editor && npm pack --dry-run --json 2>/dev/null) || return 1
  echo "$out"
  node -e '
    const files = JSON.parse(process.argv[1])[0].files.map((f) => f.path)
    const need = ["dist/index.js", "dist/index.d.ts", "dist/MarkdownEditor.svelte",
      "dist/render.js", "dist/server/index.js", "dist/server/s3.js", "README.md", "LICENSE"]
    const missing = need.filter((f) => !files.includes(f))
    const bad = files.filter((f) => /^(src|tests)\/|\.test\.|\.env|\.log$/.test(f))
    if (missing.length || bad.length) {
      console.error("missing:", missing, "unexpected:", bad); process.exit(1)
    }
    console.log(files.length + " files OK")
  ' "$out"
}

step "install" bun install --frozen-lockfile
step "lint" bunx biome ci .
step "typecheck" bun run --cwd packages/markdown-editor typecheck
step "unit tests" bun run --cwd packages/markdown-editor test
step "build" bun run --cwd packages/markdown-editor build
step "example e2e" bash -c "cd examples/markdown-editor && bunx playwright install chromium >/dev/null && bunx playwright test"
step "pack check" pack_check

if [ "$FAILED" -ne 0 ]; then echo "verify: FAIL"; exit 1; fi
echo "verify: PASS"
