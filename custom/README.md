# Fork customizations

This fork only changes the **web frontend**. It runs in the official T3 Code desktop app via
**View → Use Custom Frontend…** (see `docs/user/custom-frontends.md`); app and server stay stock.

## What is different

- `apps/web/src/custom/sidebarGlass.css`: the sidebar look (inset main panel, rounded rows,
  colours, draft highlight, dark mode).
- `apps/web/src/custom/sidebarGlass.ts`: the sidebar shows the real wallpaper behind it,
  blurred. The window is opaque, so this is emulated with a live capture of the wallpaper
  layer behind the sidebar.
- `apps/web/src/main.tsx`: starts the wallpaper capture.
- `custom/sidebar-glass/`: the capture helper (Swift). Install with `custom/sidebar-glass/install.sh`.

## How the capture works

The frontend runs `~/.t3/sidebar-glass/capture` in a short-lived terminal on the local T3
server, so it uses T3 Code's own Screen Recording permission (no permission entry, no daemon).
The helper writes `~/.t3/sidebar-glass/strip.json` (a blurred 16 × 384 JPEG); the frontend
reads it with `projects.readFile`. It captures at start, on focus/visibility, after wake, when the
window moves or the sidebar resizes, and every minute while visible. The refresh button beside
the history arrows requests a capture immediately. If macOS omits the wallpaper from the visible
windows or display capture fails, the helper looks up the wallpaper window for that display
including offscreen windows and captures it directly. This fallback can lag behind wallpaper
changes. Nothing runs while the app is closed.

## Build and use

```sh
vp i
custom/build.sh
```

Then **View → Use Custom Frontend…** → `<checkout>/apps/web/dist`. Back to stock:
**View → Restore Bundled Frontend**.

## Updating (automatic)

`custom/build.sh` writes `apps/web/public/fork-info.json` with the release the build is based on.
After T3 Code updates, the app restarts with this frontend; `apps/web/src/custom/forkUpdate.ts`
sees that the installed version differs and starts `custom/update.sh <version>` through the
server terminal: fetch tags, rebase `glass` onto `v<version>`, `vp i`, web typecheck,
`custom/build.sh`, push. The window reloads when the new build lands. Missing tag: it retries every
30 minutes. Conflicts or failures start one agent thread in T3 Code ("Frontend-Update auf …").
Log: `~/.t3/fork-frontend/update.log`. Manual run: `custom/update.sh <version from About T3 Code>`.
