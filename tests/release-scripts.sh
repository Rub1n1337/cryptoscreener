#!/usr/bin/env bash
# Checks scripts/release.sh and scripts/after-push.sh with fake git, gh, curl, timeout and sleep in a temp folder.
# No push, no network, no real scripts/release.sh: the copies in $WORK/scripts are run against fixtures.
# usage: bash tests/release-scripts.sh
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
unset GITHUB_TOKEN
BIN=$TMP/bin; WORK=$TMP/work
mkdir -p "$BIN" "$WORK/scripts" "$WORK/app" "$WORK/docs"
cp "$ROOT/scripts/release.sh" "$ROOT/scripts/after-push.sh" "$ROOT/scripts/gh-api.sh" "$ROOT/scripts/ci-result.sh" "$WORK/scripts/"
printf '#!/usr/bin/env bash\nexit 0\n' > "$WORK/scripts/check-encoding.sh"
printf '#!/usr/bin/env bash\nexit 0\n' > "$BIN/timeout"
printf '#!/usr/bin/env bash\nexit 0\n' > "$BIN/sleep"

cat > "$BIN/git" <<'EOF'
#!/usr/bin/env bash
case "$1" in
  rev-parse)
    case "${2:-}" in
      --show-toplevel) printf '%s\n' "$WORK" ;;
      --abbrev-ref) printf 'main\n' ;;
      --short) printf 'abc1234\n' ;;
      *) printf '1234567890abcdef1234567890abcdef12345678\n' ;;
    esac ;;
  status) exit 0 ;;
  pull|push) exit 0 ;;
  *) exit 0 ;;
esac
EOF

cat > "$BIN/curl" <<'EOF'
#!/usr/bin/env bash
for a in "$@"; do
  case "$a" in
    https://cryptoscreener-topaz.vercel.app/app/changes.js*)
      printf "export const CHANGELOG = [\n  {v:'%s', date:'x', title:'t', items:[]}\n];\n" "${VERCEL_VERSION:-4.1}"
      exit 0 ;;
  esac
done
printf '{"message":"Not Found"}\n'
EOF

cat > "$BIN/gh" <<'EOF'
#!/usr/bin/env bash
if [ "$1" = auth ] && [ "$2" = status ]; then
  [ "${GH_MODE:-success}" = noauth ] && exit 1
  exit 0
fi
if [ "$1" = api ]; then
  ep="$2"
  testsrun='{"id": 999, "name": "Tests", "path": ".github/workflows/tests.yml", "status": "completed", "conclusion": "success"}'
  case "$ep" in
    repos/Rub1n1337/cryptoscreener/actions/runs\?*per_page=10*)
      printf '{"total_count": 1, "workflow_runs": [%s]}\n' "$testsrun"; exit 0 ;;
    repos/Rub1n1337/cryptoscreener/actions/runs/999/jobs)
      printf '{"total_count": 0, "jobs": []}\n'; exit 0 ;;
    repos/Rub1n1337/cryptoscreener/actions/runs/999)
      printf '{"id": 999, "name": "Tests", "status": "completed", "conclusion": "success"}\n'; exit 0 ;;
    repos/Rub1n1337/cryptoscreener/actions/runs\?*)
      case "${GH_MODE:-success}" in
        api_error) exit 1 ;;
        api_error_json) printf '{"message": "Bad credentials"}\n'; exit 0 ;;
        norun) printf '{"total_count": 0, "workflow_runs": []}\n'; exit 0 ;;
        only_tests) printf '{"total_count": 1, "workflow_runs": [%s]}\n' "$testsrun"; exit 0 ;;
        still)
          printf '{"total_count": 2, "workflow_runs": [%s, {"id": 2, "name": "Deploy Supabase functions", "path": ".github/workflows/deploy-functions.yml", "status": "in_progress", "conclusion": null}]}\n' "$testsrun"; exit 0 ;;
        failure|cancelled|timed_out|startup_failure|skipped|neutral)
          printf '{"total_count": 2, "workflow_runs": [%s, {"id": 2, "name": "Deploy Supabase functions", "path": ".github/workflows/deploy-functions.yml", "status": "completed", "conclusion": "%s"}]}\n' "$testsrun" "$GH_MODE"; exit 0 ;;
        *)
          printf '{"total_count": 2, "workflow_runs": [{"id": 1, "name": "Tests", "path": ".github/workflows/tests.yml", "status": "completed", "conclusion": "failure"}, {"id": 2, "name": "Deploy Supabase functions", "path": ".github/workflows/deploy-functions.yml", "status": "completed", "conclusion": "success"}]}\n'; exit 0 ;;
      esac ;;
    repos/Rub1n1337/cryptoscreener)
      printf '{"id": 1, "full_name": "Rub1n1337/cryptoscreener"}\n'; exit 0 ;;
  esac
fi
exit 0
EOF
chmod +x "$BIN"/*

export PATH="$BIN:$PATH" WORK
printf "// x\nexport const CHANGELOG = [\n  {v:'4.1', date:'x', title:'t', items:[]}\n];\n" > "$WORK/app/changes.js"

pass=0; fail=0
report() { if [ "$1" = ok ]; then pass=$((pass+1)); printf 'PASS %s\n' "$2"; else fail=$((fail+1)); printf 'FAIL %s — %s\n' "$2" "$3"; fi; }

release_case() { # name gh_mode vercel_version docs version want_ready(yes/no)
  local name=$1 gh=$2 ver=$3 docs=$4 ver_arg=$5 want=$6 out rc has
  printf '%s\n' "$docs" > "$WORK/docs/AUDIT-STATE.md"
  out=$(GH_MODE="$gh" VERCEL_VERSION="$ver" bash "$WORK/scripts/release.sh" "$ver_arg" 2>&1); rc=$?
  has=no; printf '%s\n' "$out" | grep -qx "release $ver_arg: ready" && has=yes
  if [ "$want" = yes ]; then
    if [ "$rc" -eq 0 ] && [ "$has" = yes ]; then report ok "$name"; else report bad "$name" "rc=$rc ready=$has output=$out"; fi
  else
    if [ "$rc" -ne 0 ] && [ "$has" = no ]; then report ok "$name"; else report bad "$name" "rc=$rc ready=$has output=$out"; fi
  fi
}

after_case() { # name gh_mode vercel_version version want_zero(yes/no)
  local name=$1 gh=$2 ver=$3 ver_arg=$4 want=$5 out rc
  out=$(GH_MODE="$gh" VERCEL_VERSION="$ver" bash "$WORK/scripts/after-push.sh" "$ver_arg" 2>&1); rc=$?
  if [ "$want" = yes ]; then
    if [ "$rc" -eq 0 ]; then report ok "$name"; else report bad "$name" "rc=$rc output=$out"; fi
  else
    if [ "$rc" -ne 0 ]; then report ok "$name"; else report bad "$name" "rc=$rc output=$out"; fi
  fi
}

D41='# State
- Site: **4.1**
'
release_case 'NF1 success (Tests failure first, deploy success second)' success 4.1 "$D41" 4.1 yes
release_case 'NF1 failure' failure 4.1 "$D41" 4.1 no
release_case 'NF1 cancelled' cancelled 4.1 "$D41" 4.1 no
release_case 'NF1 timed_out' timed_out 4.1 "$D41" 4.1 no
release_case 'NF1 startup_failure' startup_failure 4.1 "$D41" 4.1 no
release_case 'NF1 skipped' skipped 4.1 "$D41" 4.1 yes
release_case 'NF1 neutral' neutral 4.1 "$D41" 4.1 yes
release_case 'NF1 still (timeout)' still 4.1 "$D41" 4.1 no
release_case 'NF1 no run at all' norun 4.1 "$D41" 4.1 yes
release_case 'NF1 Tests run only (no deploy run)' only_tests 4.1 "$D41" 4.1 yes
release_case 'NF1 API error (empty)' api_error 4.1 "$D41" 4.1 no
release_case 'NF1 API error (json)' api_error_json 4.1 "$D41" 4.1 no
release_case 'NF1 no gh sign-in' noauth 4.1 "$D41" 4.1 no
release_case 'NF2 docs 4.10 is not 4.1' success 4.1 '# State
- Site: **4.10**
' 4.1 no
release_case 'NF2 docs 14.1 is not 4.1' success 4.1 '# State
- Site: **14.1**
' 4.1 no
release_case 'NF2 docs 401 is not 4.1' success 4.1 '# State
- Site: 401
' 4.1 no
release_case 'NF2 vercel 4.10 is not 4.1' success 4.10 "$D41" 4.1 no

after_case 'NF1 after-push success' success 4.1 4.1 yes
after_case 'NF1 after-push failure nonzero' failure 4.1 4.1 no
after_case 'NF1 after-push still nonzero' still 4.1 4.1 no
after_case 'NF1 after-push API error nonzero' api_error 4.1 4.1 no
after_case 'NF1 after-push no gh nonzero' noauth 4.1 4.1 no

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
