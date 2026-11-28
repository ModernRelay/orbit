#!/usr/bin/env bash
set -euo pipefail

manifest=packages/core/package.json
version=$(jq -er .version "$manifest")
tag="v$version"

# A retry after npm succeeded reports zero new packages. The original push
# still contains the version bump. Other no-op pushes have nothing to release.
if [[ "$PUBLISHED" != true ]]; then
  previous_version=$(git show "$BEFORE_SHA:$manifest" | jq -er .version)
  if [[ "$previous_version" == "$version" ]]; then
    exit 0
  fi
fi

if git show-ref --verify --quiet "refs/tags/$tag"; then
  if [[ "$(git rev-parse "refs/tags/$tag^{commit}")" != "$GITHUB_SHA" ]]; then
    echo "Tag $tag already points to a different commit." >&2
    exit 1
  fi
  if gh release view "$tag" --repo "$GITHUB_REPOSITORY" >/dev/null; then
    exit 0
  fi
fi

notes=$(mktemp)
trap 'rm -f "$notes"' EXIT
node scripts/orbit-release-notes.mjs > "$notes"
release_args=(--repo "$GITHUB_REPOSITORY" --target "$GITHUB_SHA" --title "Orbit $tag" --notes-file "$notes")
if [[ "${version%%+*}" == *-* ]]; then
  release_args+=(--prerelease)
fi
gh release create "$tag" "${release_args[@]}"
