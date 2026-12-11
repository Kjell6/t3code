/**
 * Fork-only: after T3 Code updates, the app restarts with this frontend still built for the old
 * version. Notice that and start custom/update.sh, which rebuilds; the window reloads on its own.
 */
import { localEnvironmentId, runInServerShell } from "./serverShell";

const RECHECK_MS = 30 * 60_000;

interface ForkInfo {
  readonly version: string;
  readonly repo: string;
}

const installedVersion = () => navigator.userAgent.match(/T3Code\w*\/(\S+)/)?.[1] ?? null;
const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

async function builtFor(): Promise<ForkInfo | null> {
  try {
    const response = await fetch("/fork-info.json", { cache: "no-store" });
    return response.ok ? ((await response.json()) as ForkInfo) : null;
  } catch {
    return null;
  }
}

async function check(): Promise<void> {
  const installed = installedVersion();
  const info = await builtFor();
  if (!installed || !info || installed === info.version) return;
  const script = shellQuote(`${info.repo}/custom/update.sh`);
  // nohup and &! let the update outlive the short-lived terminal.
  const close = await runInServerShell(
    "fork-update",
    `nohup ${script} ${shellQuote(installed)} >/dev/null 2>&1 &!`,
  );
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  await close?.();
}

let started = false;

export function startForkUpdate(): void {
  if (started || !window.desktopBridge) return;
  started = true;
  const boot = setInterval(() => {
    if (!localEnvironmentId()) return;
    clearInterval(boot);
    void check();
    // A release tag can appear a little after the app update.
    setInterval(() => void check(), RECHECK_MS);
  }, 1_000);
}
