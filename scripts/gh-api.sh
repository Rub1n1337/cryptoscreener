# Sourced by ci-result.sh and after-push.sh: GitHub's API for this repository. The repository is private since 07.12, so the API
# needs a token: GITHUB_TOKEN in the environment (a fine-grained token for this repository only, «Actions: read» — it can read
# the runs and nothing else). Without one the API answers 404 and the scripts say so instead of printing nothing.
R=https://api.github.com/repos/Rub1n1337/cryptoscreener
gh_get() { if [ -n "$GITHUB_TOKEN" ]; then curl -s -H "Authorization: Bearer $GITHUB_TOKEN" "$@"; else curl -s "$@"; fi; }
gh_check() {
  gh_get "$R" | grep -q '"Not Found"' || return 0
  if [ -n "$GITHUB_TOKEN" ]; then echo "GitHub: 404 with GITHUB_TOKEN — the token has no access to Rub1n1337/cryptoscreener (or it expired)"
  else echo "GitHub: the repository is private — set GITHUB_TOKEN (fine-grained, this repository, Actions: read) to read CI"; fi
  return 1
}
