# Fork customizations

This fork only changes the **web frontend**. It runs in the official T3 Code desktop app via
**View → Use Custom Frontend…** (see `docs/user/custom-frontends.md`); app and server stay stock.

## What is different

- `apps/web/src/custom/sidebarGlass.css`: the sidebar look (inset main panel, rounded rows,
  colours, draft highlight, dark mode).
- `apps/web/src/custom/sidebarGlass.ts`: the sidebar shows the real wallpaper behind it,
  blurred. The window is opaque, so this is emulated with a live capture of the wallpaper
  layer behind the sidebar.
- `apps/web/src/main.tsx`: two lines that start it (the only upstream file touched).
- `custom/sidebar-glass/`: the capture helper (Swift). Install with `custom/sidebar-glass/install.sh`.

## How the capture works

The frontend runs `~/.t3/sidebar-glass/capture` in a short-lived terminal on the local T3
server, so it uses T3 Code's own Screen Recording permission (no permission entry, no daemon).
The helper writes `~/.t3/sidebar-glass/strip.json` (a blurred 16 × 384 JPEG); the frontend
reads it with `projects.readFile`. It captures at start, on focus/visibility, after wake, when the
window moves or the sidebar resizes, and every minute while visible. Nothing runs while the app
is closed.

## Build and use

```sh
vp i
cd apps/web && vp build
```

Then **View → Use Custom Frontend…** → `<checkout>/apps/web/dist`. Back to stock:
**View → Restore Bundled Frontend**.

## Updating

The branch `glass` is based on the release tag of the installed app
(`v<version from About T3 Code>`). Follow "Keep your fork up to date" in
`docs/user/custom-frontends.md`: rebase onto the new tag, `vp i`, `vp run check`, `vp build`.
