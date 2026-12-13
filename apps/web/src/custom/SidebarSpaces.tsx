/**
 * Fork-only: Zen-style spaces. Every space is a real, always-rendered sidebar laid out side by
 * side, so a swipe only moves them (CSS var `--space-dx`, no React render) and a switch only
 * hands the interactive flag to an already-mounted sidebar.
 */
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import { LayoutGridIcon } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore, type CSSProperties } from "react";

import { useStableCallback } from "../hooks/useStableCallback";
import { flushSync } from "react-dom";

import ThreadSidebar from "../components/Sidebar";
import { isMomentumTail } from "../components/HistorySwipeNavigation";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { SidebarChromeFooter, SidebarChromeHeader } from "../components/sidebar/SidebarChrome";
import type { SidebarRouteReveal } from "../components/sidebar/routeReveal";
import { isElectron } from "../env";
import { cn, isMacPlatform } from "../lib/utils";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { useUiStateStore } from "../uiStateStore";
import { ALL_SPACE_ID, sidebarSpacesStore, spaceIdOf, type SidebarSpace } from "./spacesStore";

// Movement before the gesture picks an axis.
const AXIS_LOCK_DISTANCE = 8;
// Horizontal travel must clearly beat vertical, or it stays a list scroll.
const HORIZONTAL_DOMINANCE = 1.5;
// Released past this share of the width, the swipe moves on to the next space.
const COMMIT_FRACTION = 0.3;
// A flick commits from a shorter distance.
const FLICK_SPEED = 7;
const FLICK_MIN_DISTANCE = 24;
// Past the first or last space the list only gives a little.
const EDGE_RESISTANCE = 0.25;
// Without trackpad phase events, this much silence counts as the fingers lifting.
const RELEASE_SILENCE_MS = 120;

type Gesture =
  | { kind: "idle" }
  | { kind: "pending"; sumX: number; sumY: number }
  | { kind: "tracking"; dx: number; sign: number; tail: number[]; recent: number[] }
  | { kind: "settling" }
  // The rest of a stream the swipe does not own, or momentum after a release.
  | { kind: "ignored"; horizontal: boolean };

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

function withCurrent(spaces: readonly SidebarSpace[], scopeKeys: readonly string[]) {
  const id = spaceIdOf(scopeKeys);
  if (spaces.some((space) => space.id === id)) return spaces;
  // A scope picked in the project menu that has no open chats still gets a place, after All.
  const custom: SidebarSpace = { id, scopeKeys, group: null };
  return [spaces[0]!, custom, ...spaces.slice(1)];
}

export function SidebarSpaces({ routeReveal }: { routeReveal: SidebarRouteReveal }) {
  const storedScopeKeys = useUiStateStore((store) => store.sidebarProjectScopeKeys);
  const liveSpaces = useSyncExternalStore(sidebarSpacesStore.subscribe, sidebarSpacesStore.get);
  const rootRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<Gesture>({ kind: "idle" });
  const spaces = withCurrent(liveSpaces, storedScopeKeys);
  const currentId = spaceIdOf(storedScopeKeys);
  const index = Math.max(
    0,
    spaces.findIndex((space) => space.id === currentId),
  );
  const readLayout = useStableCallback(() => ({ spaces, index }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- wheel and trackpad-phase listeners drive the swipe outside React
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !isMacPlatform(navigator.platform)) return;
    let frame = 0;
    let silenceTimer = 0;
    let scrollActive = false;

    const setDx = (px: number) => root.style.setProperty("--space-dx", `${px}px`);
    const width = () => root.clientWidth || 1;
    const neighbor = (step: number) => {
      const { spaces: list, index: at } = readLayout();
      return list[at + step] ?? null;
    };

    const finish = () => {
      // Momentum of the finished swipe still arrives; it must not scroll or swipe again.
      gestureRef.current = scrollActive ? { kind: "ignored", horizontal: true } : { kind: "idle" };
      sidebarSpacesStore.hold(false);
    };

    const commit = (target: SidebarSpace) => {
      flushSync(() => {
        useThreadSelectionStore.getState().clearSelection();
        useUiStateStore.getState().setSidebarProjectScopeKeys([...target.scopeKeys]);
      });
      setDx(0);
    };

    const animateTo = (from: number, to: number, onDone: () => void) => {
      cancelAnimationFrame(frame);
      const distance = Math.abs(to - from);
      const duration = Math.min(300, Math.max(140, (distance / width()) * 360));
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        setDx(from + (to - from) * easeOutCubic(t));
        if (t < 1) frame = requestAnimationFrame(step);
        else onDone();
      };
      frame = requestAnimationFrame(step);
    };

    const release = () => {
      const gesture = gestureRef.current;
      if (gesture.kind !== "tracking") return;
      const w = width();
      const recent = gesture.recent.slice(-3);
      const speed = recent.length > 0 ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
      // Fingers left (dx < 0) bring in the next space, fingers right the previous one.
      let step = 0;
      if (
        gesture.dx <= -w * COMMIT_FRACTION ||
        (speed < -FLICK_SPEED && gesture.dx < -FLICK_MIN_DISTANCE)
      )
        step = 1;
      else if (
        gesture.dx >= w * COMMIT_FRACTION ||
        (speed > FLICK_SPEED && gesture.dx > FLICK_MIN_DISTANCE)
      )
        step = -1;
      const target = step === 0 ? null : neighbor(step);
      gestureRef.current = { kind: "settling" };
      if (!target) {
        animateTo(gesture.dx, 0, finish);
        return;
      }
      animateTo(gesture.dx, -step * w, () => {
        commit(target);
        finish();
      });
    };

    const onWheel = (event: WheelEvent) => {
      let gesture = gestureRef.current;
      if (!scrollActive) {
        // No phase events (older app): silence ends the gesture instead.
        clearTimeout(silenceTimer);
        silenceTimer = window.setTimeout(() => {
          if (gestureRef.current.kind === "tracking") release();
          else if (gestureRef.current.kind !== "settling") gestureRef.current = { kind: "idle" };
        }, RELEASE_SILENCE_MS);
      }
      if (gesture.kind === "settling") {
        event.preventDefault();
        return;
      }
      if (gesture.kind === "ignored") {
        if (gesture.horizontal && Math.abs(event.deltaX) >= Math.abs(event.deltaY)) {
          event.preventDefault();
        }
        return;
      }
      if (gesture.kind === "idle") {
        if (
          event.ctrlKey ||
          event.shiftKey ||
          event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
          readLayout().spaces.length < 2
        ) {
          gestureRef.current = { kind: "ignored", horizontal: false };
          return;
        }
        gesture = { kind: "pending", sumX: 0, sumY: 0 };
        gestureRef.current = gesture;
      }
      if (gesture.kind === "pending") {
        gesture.sumX += event.deltaX;
        gesture.sumY += event.deltaY;
        const ax = Math.abs(gesture.sumX);
        const ay = Math.abs(gesture.sumY);
        if (ax + ay < AXIS_LOCK_DISTANCE) return;
        if (ax <= ay * HORIZONTAL_DOMINANCE) {
          gestureRef.current = { kind: "ignored", horizontal: false };
          return;
        }
        event.preventDefault();
        cancelAnimationFrame(frame);
        // Neighbors must not change under the fingers.
        sidebarSpacesStore.hold(true);
        const tracking: Extract<Gesture, { kind: "tracking" }> = {
          kind: "tracking",
          dx: 0,
          sign: Math.sign(gesture.sumX),
          tail: [],
          recent: [],
        };
        gestureRef.current = tracking;
        applyDelta(tracking, -gesture.sumX);
        return;
      }
      // Tracking.
      event.preventDefault();
      gesture.tail = [...gesture.tail.slice(-5), event.deltaX * gesture.sign];
      if (isMomentumTail(gesture.tail)) {
        release();
        return;
      }
      applyDelta(gesture, -event.deltaX);
    };

    // Trackpad scroll deltas run against the fingers, so the list moves by -deltaX.
    const applyDelta = (gesture: Extract<Gesture, { kind: "tracking" }>, delta: number) => {
      const w = width();
      const hasTarget = neighbor(gesture.dx + delta < 0 ? 1 : -1) !== null;
      const next = gesture.dx + delta * (hasTarget ? 1 : EDGE_RESISTANCE);
      gesture.dx = Math.max(-w, Math.min(w, next));
      gesture.recent = [...gesture.recent.slice(-4), delta];
      setDx(gesture.dx);
    };

    // Chromium brackets each trackpad scroll, momentum included, with these.
    const unsubscribeBegin = window.desktopBridge?.onTrackpadScrollBegin(() => {
      scrollActive = true;
      clearTimeout(silenceTimer);
      if (gestureRef.current.kind === "ignored") gestureRef.current = { kind: "idle" };
    });
    const unsubscribeEnd = window.desktopBridge?.onTrackpadScrollEnd(() => {
      scrollActive = false;
      const kind = gestureRef.current.kind;
      if (kind === "tracking") release();
      else if (kind !== "settling") gestureRef.current = { kind: "idle" };
    });

    root.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(silenceTimer);
      sidebarSpacesStore.hold(false);
      unsubscribeBegin?.();
      unsubscribeEnd?.();
      root.removeEventListener("wheel", onWheel);
    };
  }, [readLayout]);

  const switchTo = (space: SidebarSpace) => {
    useThreadSelectionStore.getState().clearSelection();
    useUiStateStore.getState().setSidebarProjectScopeKeys([...space.scopeKeys]);
  };

  return (
    <>
      <SidebarChromeHeader isElectron={isElectron} />
      <div
        ref={rootRef}
        data-sidebar-spaces=""
        className="relative min-h-0 flex-1 overflow-clip"
        style={{ "--space-dx": "0px" } as CSSProperties}
      >
        {spaces.map((space, position) => {
          const offset = position - index;
          const active = offset === 0;
          return (
            <div
              key={space.id}
              className="absolute inset-0 flex flex-col"
              inert={!active}
              aria-hidden={active ? undefined : true}
              style={{
                transform: `translateX(calc(${offset * 100}% + var(--space-dx)))`,
                // Spaces further than one swipe away are kept rendered, just not painted.
                visibility: Math.abs(offset) > 1 ? "hidden" : undefined,
              }}
            >
              <ThreadSidebar
                routeReveal={routeReveal}
                space={{ scopeKeys: space.scopeKeys, interactive: active }}
              />
            </div>
          );
        })}
      </div>
      {currentId !== ALL_SPACE_ID && spaces.length > 1 ? (
        <SpaceIndicator spaces={spaces} index={index} onSelect={switchTo} />
      ) : null}
      <SidebarChromeFooter />
    </>
  );
}

function SpaceIndicator(props: {
  readonly spaces: readonly SidebarSpace[];
  readonly index: number;
  readonly onSelect: (space: SidebarSpace) => void;
}) {
  return (
    <div className="flex shrink-0 items-center justify-center gap-1 px-2 pt-1.5 pb-0.5">
      {props.spaces.map((space, position) => {
        const label = space.group?.displayName ?? (space.id === ALL_SPACE_ID ? "All projects" : "");
        return (
          <button
            key={space.id}
            type="button"
            aria-label={label}
            aria-current={position === props.index ? "true" : undefined}
            onClick={() => props.onSelect(space)}
            className={cn(
              "inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground transition-[opacity,background-color]",
              position === props.index
                ? "bg-sidebar-row-active opacity-100"
                : "opacity-45 hover:bg-sidebar-row-hover hover:opacity-90",
            )}
          >
            {space.group ? (
              <ProjectFavicon
                project={space.group}
                fallbackProjects={groupIconFallbacks(space.group.memberProjects, space.group)}
                className="size-3.5"
              />
            ) : (
              <LayoutGridIcon className="size-3.5" />
            )}
          </button>
        );
      })}
    </div>
  );
}
