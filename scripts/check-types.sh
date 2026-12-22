# Types: `deno check` of the Edge Functions (bot, tg, auth, trend) and `tsc --checkJs` of the site modules listed in tsconfig.json.
# Run by .github/workflows/tests.yml (job «lint»); needs Deno and Node (npx downloads TypeScript, pinned).
#   bash scripts/check-types.sh
bad=0
for fn in bot tg auth trend; do
  if out=$(deno check --no-lock "supabase/functions/$fn/index.ts" 2>&1); then echo "deno check $fn: ok"
  else bad=1; echo "deno check $fn: FAILED"; echo "$out" | sed 's/\x1b\[[0-9;]*m//g' | grep -v '^Download'
    [ -n "$GITHUB_ACTIONS" ] && echo "::error title=deno check $fn::$(echo "$out" | sed 's/\x1b\[[0-9;]*m//g' | grep -c 'TS[0-9]') type errors — see the job log"
  fi
done
if out=$(npx --yes -p typescript@5.6.3 tsc -p tsconfig.json --pretty false 2>&1); then echo "tsc (@ts-check modules): ok"
else bad=1; echo "tsc: FAILED"; echo "$out"
  [ -n "$GITHUB_ACTIONS" ] && echo "$out" | grep -E '^[^ ].*\([0-9]+,[0-9]+\): error' | head -30 | sed -E 's/^([^(]+)\(([0-9]+),([0-9]+)\): error (.*)$/::error file=\1,line=\2,col=\3::\4/'
fi
[ $bad = 0 ]
