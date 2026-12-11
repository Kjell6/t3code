#!/bin/zsh
# Builds the fork's frontend into apps/web/dist (the folder T3 Code loads) and records which app
# version it was built for, so the frontend can tell when the installed app has moved on.
set -eu
repo=${0:A:h:h}
cd "$repo"
tag=$(git describe --tags --abbrev=0 --match 'v*' HEAD)
printf '{"version":"%s","repo":"%s"}\n' "${tag#v}" "$repo" > apps/web/public/fork-info.json
cd apps/web
vp build
