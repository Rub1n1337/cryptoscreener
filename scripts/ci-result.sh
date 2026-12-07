# Waits for the Tests run (.github/workflows/tests.yml) of a commit and prints its result with GITHUB_TOKEN (scripts/gh-api.sh: the repository is private since 07.12):
# the run's link and conclusion, then the annotations — smoke writes one line per width and sign-in state (::notice:: when
# clean, ::error:: with what broke), the API shows them as text, the run's log is a zip.
#   bash scripts/ci-result.sh            # the commit at HEAD
#   bash scripts/ci-result.sh <sha>
# A push that touches none of the workflow's paths has no Tests run: after ~3 min it says so.
. "$(dirname "$0")/gh-api.sh"; gh_check || exit 2
SHA=$(git rev-parse "${1:-HEAD}")   # the API wants the full sha: a short one never matched and the wait ran 20 min
id=''
for i in $(seq 1 60); do
  j=$(gh_get "$R/actions/runs?head_sha=$SHA&per_page=10" | tr -d '\n' | grep -o '"id": *[0-9]*, *"name": *"Tests"[^}]*' | head -1)
  id=$(echo "$j" | grep -o '^"id": *[0-9]*' | grep -o '[0-9]*$')
  st=$(echo "$j" | grep -o '"status": *"[a-z_]*"' | grep -o '"[a-z_]*"$' | tr -d '"')
  [ -z "$id" ] && [ "$i" -ge 9 ] && { echo "no Tests run for ${SHA:0:7} (no matching paths?)"; exit 0; }
  [ "$st" = completed ] && break
  sleep 20
done
co=$(gh_get "$R/actions/runs/$id" | grep -o '"conclusion": *"\?[a-z_]*' | grep -o '[a-z_]*$')
echo "Tests ${SHA:0:7}: ${co:-$st} https://github.com/Rub1n1337/cryptoscreener/actions/runs/$id"
for cr in $(gh_get "$R/actions/runs/$id/jobs" | grep -o '"check_run_url": *"[^"]*"' | grep -o '[0-9]*"$' | tr -d '"'); do
  gh_get "$R/check-runs/$cr/annotations?per_page=100" | tr -d '\n' | grep -o '"title": *"[^"]*", *"message": *"[^"]*"' \
    | grep -v 'Node.js 20' | sed 's/"title": *"\([^"]*\)", *"message": *"\([^"]*\)"/  \1: \2/'
done
[ "$co" = success ]
