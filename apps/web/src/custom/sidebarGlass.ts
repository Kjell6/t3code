/**
 * Fork-only: the sidebar shows the real wallpaper behind it, blurred. The window is opaque, so a
 * helper (custom/sidebar-glass) captures the wallpaper through the local server's terminal, under
 * T3 Code's own Screen Recording permission. See custom/README.md.
 */
import { WS_METHODS } from "@t3tools/contracts";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";
import { observeResize } from "../lib/observeResize";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { terminalEnvironment } from "../state/terminal";

import "./sidebarGlass.css";

const HELPER = "~/.t3/sidebar-glass/capture";
const OUTPUT = "~/.t3/sidebar-glass/strip.json";
const THREAD_ID = "custom-sidebar-glass";
const STORAGE_KEY = "custom:sidebar-glass:last";
const REFRESH_MS = 60_000;
const WAKE_GAP_MS = 90_000;
const MOVE_POLL_MS = 1_000;
const SETTLE_MS = 400;
const RESULT_TIMEOUT_MS = 15_000;

const readFile = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "custom:sidebar-glass:read",
  tag: WS_METHODS.projectsReadFile,
});

const quiet = { reportFailure: false, reportDefect: false } as const;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function applyImage(jpegBase64: string) {
  document.documentElement.style.setProperty(
    "--sidebar-glass-image",
    `url("data:image/jpeg;base64,${jpegBase64}")`,
  );
}

/** The sidebar's rectangle on screen, in points (global, origin top left). */
function sidebarScreenRect(): [number, number, number, number] | null {
  const sidebar = document.querySelector<HTMLElement>('[data-slot="sidebar-container"]');
  const rect = sidebar?.getBoundingClientRect();
  if (!rect || rect.width < 8 || window.innerWidth === 0) return null;
  // CSS pixels differ from screen points when the app is zoomed.
  const zoom = window.outerWidth / window.innerWidth || 1;
  return [
    Math.round(window.screenX + rect.left * zoom),
    Math.round(window.screenY),
    Math.round(rect.width * zoom),
    Math.round(window.outerHeight),
  ];
}

async function readResult(environmentId: string, seq: string): Promise<string | null> {
  const deadline = Date.now() + RESULT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(250);
    const result = await runAtomCommand(
      appAtomRegistry,
      readFile,
      { environmentId, input: { cwd: "/", relativePath: OUTPUT, allowMissing: true } } as never,
      quiet,
    );
    if (result._tag !== "Success") continue;
    try {
      const parsed = JSON.parse((result.value as { contents: string }).contents) as {
        seq?: string;
        jpeg?: string;
      };
      if (parsed.seq === seq && parsed.jpeg) return parsed.jpeg;
    } catch {
      // Not written yet.
    }
  }
  return null;
}

let running = false;
let pending = false;
let seqCounter = 0;

async function capture(): Promise<void> {
  if (running) {
    pending = true;
    return;
  }
  const environmentId = appAtomRegistry.get(localEnvironmentIdAtom);
  const rect = sidebarScreenRect();
  if (!environmentId || !rect) return;
  running = true;
  const seq = `${Date.now()}-${++seqCounter}`;
  const terminalId = `capture-${seq}`;
  const session = { threadId: THREAD_ID, terminalId };
  try {
    const opened = await runAtomCommand(
      appAtomRegistry,
      terminalEnvironment.open,
      { environmentId, input: { ...session, cwd: "/", cols: 200, rows: 4 } } as never,
      quiet,
    );
    if (opened._tag !== "Success") return;
    // A leading space and no HISTFILE keep the user's shell history clean.
    const command = ` unset HISTFILE; ${HELPER} ${rect.join(" ")} ${seq} ${OUTPUT}; exit\r`;
    await runAtomCommand(
      appAtomRegistry,
      terminalEnvironment.write,
      { environmentId, input: { ...session, data: command } } as never,
      quiet,
    );
    const jpeg = await readResult(environmentId, seq);
    if (jpeg) {
      applyImage(jpeg);
      localStorage.setItem(STORAGE_KEY, jpeg);
    }
    await runAtomCommand(
      appAtomRegistry,
      terminalEnvironment.close,
      { environmentId, input: session } as never,
      quiet,
    );
  } finally {
    running = false;
    if (pending) {
      pending = false;
      void capture();
    }
  }
}

let settleTimer: ReturnType<typeof setTimeout> | undefined;
function captureSoon() {
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => void capture(), SETTLE_MS);
}

let started = false;

export function startSidebarGlass(): void {
  if (started || typeof window === "undefined" || !window.desktopBridge) return;
  started = true;

  const last = localStorage.getItem(STORAGE_KEY);
  if (last) applyImage(last);

  // Start once the sidebar and the local environment are there.
  const boot = setInterval(() => {
    if (sidebarScreenRect() && appAtomRegistry.get(localEnvironmentIdAtom)) {
      clearInterval(boot);
      void capture();
    }
  }, 500);

  window.addEventListener("focus", captureSoon);
  window.addEventListener("resize", captureSoon);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") captureSoon();
  });

  // Window moves have no DOM event; a cheap position check covers them. A long gap between
  // ticks means the Mac slept, so capture right away.
  let lastTick = Date.now();
  let lastRefresh = Date.now();
  let lastPosition = `${window.screenX},${window.screenY}`;
  setInterval(() => {
    const now = Date.now();
    const slept = now - lastTick > WAKE_GAP_MS;
    lastTick = now;
    if (document.visibilityState !== "visible") return;
    const position = `${window.screenX},${window.screenY}`;
    if (slept || position !== lastPosition || now - lastRefresh > REFRESH_MS) {
      lastPosition = position;
      lastRefresh = now;
      captureSoon();
    }
  }, MOVE_POLL_MS);

  // Sidebar width changes (dragging, collapsing).
  let observed: Element | null = null;
  let stopObserving = () => {};
  setInterval(() => {
    const sidebar = document.querySelector('[data-slot="sidebar-container"]');
    if (sidebar && sidebar !== observed) {
      stopObserving();
      stopObserving = observeResize(sidebar, captureSoon);
      observed = sidebar;
    }
  }, 2_000);
}
