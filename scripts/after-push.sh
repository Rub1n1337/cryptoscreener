#!/usr/bin/env bash
# After `git push`: waits for Vercel to serve the site version and for the GitHub Actions run of this commit (functions deploy),
# and prints one line for each. usage: scripts/after-push.sh 2.51   (no version: the functions only)
v="$1"; sha=$(git rev-parse HEAD); site=https://cryptoscreener-topaz.vercel.app; . "$(dirname "$0")/gh-api.sh"; api=$R
wait10() { timeout 10 tail -f /dev/null; }
bad=0
if [ -n "$v" ]; then
  for i in $(seq 1 18); do
    got=$(curl -s "$site/app/changes.js?nc=$RANDOM" | grep -o "v:'[0-9.]*'" | head -1)   # CHANGELOG[0].v (in index.html up to 2.129)
    [ "$got" = "v:'$v'" ] && { echo "vercel: $v"; break; }
    if [ "$i" = 18 ]; then echo "vercel: still $got after 3 min — redeploy by hand (create_deployment withLatestCommit)"; bad=1; fi
    wait10
  done
fi
if ! gh_check; then echo "actions: not checked — no GitHub access"; exit 1; fi
for i in $(seq 1 24); do
  runs=$(gh_get "$api/actions/runs?head_sha=$sha")
  if echo "$runs" | grep -q '"total_count": *0'; then
    if [ "$i" -ge 3 ]; then echo "actions: no run for this commit (functions unchanged)"; break; fi
    wait10; continue
  fi
  if ! echo "$runs" | grep -q '"workflow_runs"'; then
    msg=$(echo "$runs" | tr -d '\n' | sed -n 's/.*"message": *"\([^"]*\)".*/\1/p')
    echo "actions: GitHub API error${msg:+ ($msg)}"; exit 1
  fi
  run=$(echo "$runs" | tr -d '\n' | grep -o '"id": *[0-9]*, *"name": *"Deploy Supabase functions"[^}]*' | head -1)
  if [ -z "$run" ]; then
    if [ "$i" -ge 3 ]; then echo "actions: no run for this commit (functions unchanged)"; break; fi
    wait10; continue
  fi
  st=$(echo "$run" | grep -o '"status": *"[a-z_]*"' | head -1 | cut -d'"' -f4)
  co=$(echo "$run" | grep -o '"conclusion": *"[a-z_]*"' | head -1 | cut -d'"' -f4)
  if [ "$st" = completed ]; then
    echo "actions: ${co:-unknown}"
    case "$co" in success|skipped|neutral) ;; *) bad=1 ;; esac
    break
  fi
  if [ "$i" = 24 ]; then echo "actions: still ${st:-unknown} after 4 min"; bad=1; fi
  wait10
done
exit $bad
