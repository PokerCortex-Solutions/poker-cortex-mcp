#!/usr/bin/env bash
# Publish tools/cortex-mcp from the product monorepo to the public poker-cortex-mcp repository.
#
# The monorepo is the source of truth and its history never leaves this machine: each run turns the
# current tree of tools/cortex-mcp into ONE squashed commit on top of the previous published commit
# (tracked in the local ref refs/poker-cortex-mcp/public) and pushes it. The first run creates the
# root commit. Pull requests on the public repo are applied here by hand, then republished.
#
#   scripts/publish-subtree.sh <remote url> [branch]      e.g. git@github.com:PokerCortex-Solutions/poker-cortex-mcp.git main
#
# Refuses to push when the tree holds anything that looks like a token, a .env file, a tarball, a
# local or test host name (the test host and the ticket board share one domain), or the DevTools
# settings. Add further host names to FORBIDDEN below.
set -euo pipefail

REMOTE="${1:?usage: $0 <git remote url> [branch]}"
BRANCH="${2:-main}"
PREFIX="tools/cortex-mcp"
REF="refs/poker-cortex-mcp/public"
FORBIDDEN='cxa_[A-Za-z0-9_-]{8,}|localhost:5267|2cardrangeviewer|toolSettings|ADMIN_PASSWORD'

cd "$(git rev-parse --show-toplevel)"

if [ -n "$(git status --porcelain -- "$PREFIX")" ]; then
  echo "refuse: $PREFIX has uncommitted changes; commit them first so the published tree is a committed one" >&2
  exit 1
fi

tree="$(git rev-parse "HEAD:$PREFIX")"

if git ls-tree -r --name-only "$tree" | grep -E '(^|/)\.env$|\.tgz$|node_modules/|^dist/' ; then
  echo "refuse: the tree carries a secret file, a tarball or build output (see above)" >&2
  exit 1
fi

if git grep -nE "$FORBIDDEN" "$tree" -- . ':!scripts/publish-subtree.sh' ; then
  echo "refuse: the tree carries a forbidden pattern (see above)" >&2
  exit 1
fi

version="$(git show "$tree:package.json" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).version")"
parent_args=()
if parent="$(git rev-parse -q --verify "$REF" 2>/dev/null)"; then
  if [ "$(git rev-parse "$parent^{tree}")" = "$tree" ]; then
    echo "nothing to publish: the tree equals the last published commit ($parent)"
    exit 0
  fi
  parent_args=(-p "$parent")
fi

# The "+" form: macOS ships bash 3.2, where an empty array under "set -u" counts as unbound.
commit="$(git commit-tree "$tree" ${parent_args[@]+"${parent_args[@]}"} -m "poker-cortex-mcp $version")"
git update-ref "$REF" "$commit"
git push "$REMOTE" "$commit:refs/heads/$BRANCH"
echo "published $PREFIX as $commit (poker-cortex-mcp $version) to $REMOTE $BRANCH"
echo "next: git tag v$version $commit && git push $REMOTE v$version   # triggers .github/workflows/publish.yml"
