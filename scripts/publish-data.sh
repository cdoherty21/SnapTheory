#!/usr/bin/env bash
# Publish generated files only from the exact main revision they were built against.
# Never rebase an old report onto a newer schedule, model, or another data snapshot.
set -euo pipefail
expected="${1:?expected checked-out revision}"
test "${GITHUB_REF:-}" = refs/heads/main
test "$(git rev-parse HEAD^)" = "$expected"
new="$(git rev-parse HEAD)"
for delay in 1 2 4; do
  remote="$(git ls-remote --exit-code origin refs/heads/main | cut -f1)"
  if [ "$remote" = "$new" ]; then exit 0; fi
  if [ "$remote" != "$expected" ]; then
    echo '::error::main advanced while the data was building. Rebuild against current main; no generated data was overwritten.'
    exit 1
  fi
  # This is a normal fast-forward update; GitHub rejects any race after the check.
  if git push origin HEAD:refs/heads/main; then exit 0; fi
  sleep "$delay"
done
echo '::error::Data publish did not reach main after three attempts.'
exit 1
