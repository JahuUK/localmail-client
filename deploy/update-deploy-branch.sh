#!/usr/bin/env bash
# Commits the Portainer stack file, pinned to the given image tag, to the
# `deploy` branch. Usage: deploy/update-deploy-branch.sh <tag>
set -euo pipefail

tag="$1"
root="$(git rev-parse --show-toplevel)"
work="$(mktemp -d)"
trap 'cd "$root"; git -C "$root" worktree remove --force "$work/deploy" 2>/dev/null || true; rm -rf "$work"' EXIT

if git -C "$root" fetch --depth=1 origin deploy 2>/dev/null; then
  git -C "$root" worktree add --detach "$work/deploy" FETCH_HEAD
else
  git -C "$root" worktree add --orphan -b deploy-first "$work/deploy"
fi

sed "s/LOCALMAIL_TAG:-latest/LOCALMAIL_TAG:-$tag/" "$root/deploy/portainer-stack.yml" \
  > "$work/deploy/docker-compose.yml"
grep -q "LOCALMAIL_TAG:-$tag}" "$work/deploy/docker-compose.yml"

cd "$work/deploy"
git add docker-compose.yml
if git diff --cached --quiet; then
  echo "deploy already points at $tag"
  exit 0
fi
git -c user.name="github-actions[bot]" \
    -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
    commit -m "Deploy $tag"
git push origin HEAD:refs/heads/deploy
