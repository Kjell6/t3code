#!/bin/zsh
# Usage: update.sh <installed app version>
# Started by the fork's frontend when the installed T3 Code no longer matches the version it was
# built for. Rebases the branch onto that release tag and rebuilds; T3 Code reloads the window
# when the new build lands. Anything it cannot do alone goes to an agent thread in T3 Code.
set -u
version=$1
tag="v$version"
repo=${0:A:h:h}
state=~/.t3/fork-frontend
mkdir -p "$state"
exec >>"$state/update.log" 2>&1
echo "== $(date '+%F %T') update to $tag"

lock="$state/update.lock"
if ! mkdir "$lock" 2>/dev/null; then
  if [[ -n $(find "$lock" -maxdepth 0 -mmin +30) ]]; then
    rmdir "$lock" && mkdir "$lock" || exit 0
  else
    echo "already running"
    exit 0
  fi
fi
trap 'rmdir "$lock" 2>/dev/null' EXIT
cd "$repo"

# The agent for update problems: DeepSeek V4.1 Flash via OpenCode Go.
agent=(--provider opencode --model opencode-go/deepseek-v4.1-flash)

handoff() {
  echo "handing off: $1"
  local marker="$state/agent-$version"
  if [[ -e $marker ]]; then
    echo "agent already started for $version"
    exit 1
  fi
  local message="Das automatische Frontend-Update dieses Forks auf T3 Code $version ist hängen geblieben: $1

Bring den Branch glass auf den Tag $tag, wie in docs/user/custom-frontends.md unter \"Keep your fork up to date\" beschrieben. Läuft schon ein Rebase, setz ihn fort statt neu anzufangen. Behalte die Absicht der Fork-Änderungen (custom/README.md) und übernimm die neuen APIs von upstream. Danach: vp i, vp run --filter @t3tools/web typecheck, custom/build.sh (T3 Code lädt das neue Frontend dann von selbst), git push --force-with-lease origin glass. Pushe nie nach upstream. Das Log steht in ~/.t3/fork-frontend/update.log. Sag am Ende kurz auf Deutsch, welche Konflikte du gelöst hast."
  if ! t3 thread start "${agent[@]}" --title "Frontend-Update auf $version" "$repo" "$message"; then
    t3 project add "$repo" && t3 thread start "${agent[@]}" --title "Frontend-Update auf $version" "$repo" "$message"
  fi && touch "$marker" && echo "agent started"
  exit 1
}

git fetch -q upstream --tags || { echo "fetch failed"; exit 1; }
if ! git rev-parse -q --verify "refs/tags/$tag^{commit}" >/dev/null; then
  echo "tag $tag not published yet"
  exit 0
fi
[[ $(git branch --show-current) == glass ]] || handoff "Die Arbeitskopie steht nicht auf dem Branch glass."
[[ -z $(git status --porcelain) ]] || handoff "Die Arbeitskopie hat ungesicherte Änderungen."
git rebase -q "$tag" || handoff "git rebase $tag hat Konflikte."
vp i || handoff "vp i ist fehlgeschlagen."
vp exec effect-tsgo vp check apps/web/src >/dev/null || handoff "Der Typecheck ist fehlgeschlagen."
custom/build.sh >/dev/null || handoff "Der Build ist fehlgeschlagen."
git push -q --force-with-lease origin glass || echo "push failed (the local build is in place)"
echo "done: frontend now on $tag"
