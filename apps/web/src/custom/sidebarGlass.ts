/**
 * Fork-only: the sidebar shows the real wallpaper behind it, blurred. The window is opaque, so a
 * helper (custom/sidebar-glass) captures the wallpaper through the local server's terminal, under
 * T3 Code's own Screen Recording permission. See custom/README.md.
 */
import { observeResize } from "../lib/observeResize";

import { localEnvironmentId, readHostFile, runInServerShell } from "./serverShell";
import "./sidebarGlass.css";

const HELPER = "~/.t3/sidebar-glass/capture";
const OUTPUT = "~/.t3/sidebar-glass/strip.json";
const STORAGE_KEY = "custom:sidebar-glass:last";
const REFRESH_MS = 60_000;
const WAKE_GAP_MS = 90_000;
const MOVE_POLL_MS = 1_000;
const SETTLE_MS = 400;
const RESULT_TIMEOUT_MS = 15_000;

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

async function readResult(seq: string): Promise<string | null> {
  const deadline = Date.now() + RESULT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(250);
    const contents = await readHostFile(OUTPUT);
    if (contents === null) continue;
    try {
      const parsed = JSON.parse(contents) as { seq?: string; jpeg?: string };
      if (parsed.seq === seq && parsed.jpeg) return parsed.jpeg;
    } catch {
      // Not written yet.
    }
  }
  return null;
}

let running: Promise<boolean> | undefined;
let pending = false;
let seqCounter = 0;

async function captureOnce(): Promise<boolean> {
  const rect = sidebarScreenRect();
  if (!localEnvironmentId() || !rect) return false;
  const seq = `${Date.now()}-${++seqCounter}`;
  const close = await runInServerShell("glass", `${HELPER} ${rect.join(" ")} ${seq} ${OUTPUT}`);
  if (!close) return false;
  try {
    const jpeg = await readResult(seq);
    if (!jpeg) return false;
    applyImage(jpeg);
    localStorage.setItem(STORAGE_KEY, jpeg);
    return true;
  } finally {
    await close();
  }
}

function capture(): Promise<boolean> {
  if (running) {
    pending = true;
    return running;
  }
  running = captureOnce()
    .catch(() => false)
    .finally(() => {
      running = undefined;
      if (pending) {
        pending = false;
        void capture();
      }
    });
  return running;
}

export function refreshSidebarGlass(): Promise<boolean> {
  clearTimeout(settleTimer);
  return running ?? capture();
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
    if (sidebarScreenRect() && localEnvironmentId()) {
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
