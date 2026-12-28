#!/usr/bin/env bash
# A release in one command, after the session has written its CHANGELOG entry and its docs:
#   bash scripts/release.sh 4.1        (on main or v4: pushes that branch)
#   bash scripts/release.sh 4.1 v4     (from a session's worktree branch: pushes HEAD to v4)
# 1. checks before the push: CHANGELOG[0].v is the version (app/changes.js), docs/AUDIT-STATE.md names it, nothing left
#    uncommitted, the encoding hook is clean;
# 2. pulls (rebase) and pushes the current branch (the pre-push hook runs ESLint and types);
# 3. waits: on main — Vercel serving the version and the functions deploy (scripts/after-push.sh); on any branch — the Tests
#    run of the pushed commit (scripts/ci-result.sh). The v4 preview is behind Vercel's sign-in, so its served version isn't read.
# Ends with one line: «release 4.1: ready» or what is wrong. It writes no texts itself: the entry and the docs are the session's.
set -u
v=${1:-}; [ -n "$v" ] || { echo "usage: bash scripts/release.sh <version>"; exit 2; }
cd "$(git rev-parse --show-toplevel)" || exit 2
bad=()
top=$(grep -o "v:'[0-9.]*'" app/changes.js | head -1)
[ "$top" = "v:'$v'" ] || bad+=("CHANGELOG[0] is $top, not v:'$v' (app/changes.js)")
v_re=$(printf '%s' "$v" | sed 's/[^0-9A-Za-z_-]/\\&/g')
grep -Eq "(^|[^0-9])${v_re}([^0-9]|$)" docs/AUDIT-STATE.md || bad+=("docs/AUDIT-STATE.md doesn't mention $v (CLAUDE.md: update it with every release)")
[ -z "$(git status --porcelain --untracked-files=no)" ] || bad+=("uncommitted changes: commit them first ($(git status --porcelain --untracked-files=no | wc -l) files)")
enc=$(bash scripts/check-encoding.sh 2>&1) || bad+=("encoding: $enc")
# GitHub skips every workflow of a push whose last commit says so (the baselines' commit does): the functions would stay old (4.2)
if [ "${2:-$(git rev-parse --abbrev-ref HEAD)}" = main ] && git log -1 --format=%B | grep -Fq '[skip ci]'; then
  bad+=("the last commit says [skip ci]: the functions would not deploy — commit the release's documents on top first")
fi
if [ ${#bad[@]} -gt 0 ]; then printf 'release %s: not pushed —\n' "$v"; printf '  - %s\n' "${bad[@]}"; exit 1; fi

br=$(git rev-parse --abbrev-ref HEAD)
target=${2:-}; [ -z "$target" ] && case "$br" in main|v4) target=$br;; esac
[ -n "$target" ] || { echo "release $v: which branch? a session's worktree branch ($br) pushes elsewhere — bash scripts/release.sh $v v4"; exit 2; }
echo "release $v: pushing $(git rev-parse --short HEAD) to $target…"
git fetch -q origin "$target" || { echo "release $v: fetch failed"; exit 1; }
# a rebase only when the target has commits of its own: it would replay a merged history (v4 → main, 4.0) and stop on old conflicts
git merge-base --is-ancestor "origin/$target" HEAD || git pull -q --rebase origin "$target" || { echo "release $v: rebase on origin/$target failed — resolve, then run again"; exit 1; }
git push -q origin "HEAD:$target" || { echo "release $v: push refused (pre-push hook or remote) — see above"; exit 1; }

ok=1
if [ "$target" = main ]; then
  out=$(bash scripts/after-push.sh "$v"); ap=$?; echo "$out"
  [ "$ap" = 0 ] || ok=0
  echo "$out" | grep -Fxq "vercel: $v" || ok=0
  echo "$out" | grep -Eq '^actions: (success|skipped|neutral|no run for this commit)' || ok=0
fi
ci=$(bash scripts/ci-result.sh 2>&1); echo "$ci" | head -1
echo "$ci" | head -1 | grep -qE ': success|no Tests run' || { ok=0; echo "$ci" | tail -n +2 | grep -vE ': clean|: same|: written|^ *$' | head -15; }
[ $ok = 1 ] && echo "release $v: ready" || { echo "release $v: pushed, but see above"; exit 1; }
