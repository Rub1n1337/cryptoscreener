# Sourced by ci-result.sh and after-push.sh: GitHub's API for this repository. The repository is private since 07.12, so the API
# needs a sign-in. First choice: the GitHub CLI signed in on this computer (`gh auth login`, done by the owner 07.12) — it keeps
# its own token. Otherwise GITHUB_TOKEN in the environment (a fine-grained token for this repository only, «Actions: read»).
# Without either the API answers 404 and the scripts say so instead of printing nothing.
R=https://api.github.com/repos/Rub1n1337/cryptoscreener
GH=$(command -v gh 2>/dev/null || { [ -x "/c/Program Files/GitHub CLI/gh.exe" ] && echo "/c/Program Files/GitHub CLI/gh.exe"; })
gh_get() {
  if [ -n "$GITHUB_TOKEN" ]; then curl -s -H "Authorization: Bearer $GITHUB_TOKEN" "$@"
  elif [ -n "$GH" ] && "$GH" auth status >/dev/null 2>&1; then "$GH" api "${1#https://api.github.com/}" 2>/dev/null
  else curl -s "$@"; fi
}
gh_check() {
  gh_get "$R" | grep -q '"Not Found"' || return 0
  if [ -n "$GITHUB_TOKEN" ]; then echo "GitHub: 404 with GITHUB_TOKEN — the token has no access to Rub1n1337/cryptoscreener (or it expired)"
  else echo "GitHub: the repository is private — sign in with \`gh auth login\` (or set GITHUB_TOKEN: fine-grained, this repository, Actions: read)"; fi
  return 1
}
