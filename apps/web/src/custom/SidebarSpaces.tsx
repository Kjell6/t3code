/**
 * Fork-only: Zen-style spaces. Every space is a real, always-rendered sidebar laid out side by
 * side on one track; a swipe only moves that track (one compositor transform per frame, no React
 * render), and a switch only hands the interactive flag to an already-mounted sidebar.
 */
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import { LayoutGridIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";

import { useStableCallback } from "../hooks/useStableCallback";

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
// A flick (px per ms) commits from a shorter distance.
const FLICK_SPEED = 0.6;
const FLICK_MIN_DISTANCE = 24;
// The snap is a critically damped spring that starts at the fingers' speed (rad/s).
const SPRING_STIFFNESS = 24;
// Past the first or last space the list only gives a little.
const EDGE_RESISTANCE = 0.25;
// Without trackpad phase events, this much silence counts as the fingers lifting.
const RELEASE_SILENCE_MS = 120;

type Gesture =
  | { kind: "idle" }
  | { kind: "pending"; sumX: number; sumY: number }
  | {
      kind: "tracking";
      dx: number;
      sign: number;
      tail: number[];
      samples: { t: number; dx: number }[];
    }
  | { kind: "settling" }
  // The rest of a stream the swipe does not own, or momentum after a release.
  | { kind: "ignored"; horizontal: boolean };

const wrap = (value: number, size: number) => ((value % size) + size) % size;

/** Where a space sits relative to the current one: 0, then 1, 2, … to the right, and the last
 *  one at -1, so swiping past either end lands on the other end. */
function circularOffset(position: number, index: number, size: number) {
  const distance = wrap(position - index, size);
  return size > 2 && distance === size - 1 ? -1 : distance;
}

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
  const trackRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<Gesture>({ kind: "idle" });
  const spaces = withCurrent(liveSpaces, storedScopeKeys);
  const currentId = spaceIdOf(storedScopeKeys);
  const index = Math.max(
    0,
    spaces.findIndex((space) => space.id === currentId),
  );
  const readLayout = useStableCallback(() => ({ spaces, index }));

  // At rest the track shows the current space; during a swipe the gesture owns the transform.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the swipe writes this transform outside React
  useLayoutEffect(() => {
    const kind = gestureRef.current.kind;
    if (kind === "tracking" || kind === "settling") return;
    const track = trackRef.current;
    if (!track) return;
    // The new current space now sits at offset 0, so the track goes back to rest.
    track.dataset.spaceIndex = String(index);
    track.style.transform = "translate3d(0, 0, 0)";
    // With two spaces the other one may have been moved to the left for a rightward swipe.
    for (const element of track.querySelectorAll<HTMLElement>("[data-space-other]"))
      element.style.translate = "";
  }, [index]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- wheel and trackpad-phase listeners drive the swipe outside React
  useEffect(() => {
    const root = rootRef.current;
    const track = trackRef.current;
    if (!root || !track || !isMacPlatform(navigator.platform)) return;
    let frame = 0;
    let paintFrame = 0;
    let pendingDx = 0;
    let silenceTimer = 0;
    let scrollActive = false;

    const width = () => root.clientWidth || 1;
    const place = (dx: number) => {
      track.style.transform = `translate3d(${dx}px, 0, 0)`;
      // Two spaces: the single other one follows the fingers to whichever side opens up.
      if (readLayout().spaces.length === 2) {
        const other = track.querySelector<HTMLElement>("[data-space-other]");
        if (other) other.style.translate = dx > 0 ? "-200%" : "";
      }
    };
    // Wheel events come faster than frames; paint the latest offset once per frame.
    const setDx = (px: number) => {
      pendingDx = px;
      if (paintFrame) return;
      paintFrame = requestAnimationFrame(() => {
        paintFrame = 0;
        place(pendingDx);
      });
    };
    const neighbor = (step: number) => {
      const { spaces: list, index: at } = readLayout();
      return list.length < 2 ? null : (list[wrap(at + step, list.length)] ?? null);
    };

    const finish = () => {
      track.style.willChange = "";
      // Momentum of the finished swipe still arrives; it must not scroll or swipe again.
      gestureRef.current = scrollActive ? { kind: "ignored", horizontal: true } : { kind: "idle" };
      sidebarSpacesStore.hold(false);
    };

    const commit = (target: SidebarSpace, step: number) => {
      // The track already shows the target; the store catches up after this frame is painted,
      // so the re-render of the sidebars never lands on an animation frame.
      place(-step * width());
      requestAnimationFrame(() =>
        setTimeout(() => {
          // Finish first: the re-render's layout effect only resets the track when idle.
          finish();
          useThreadSelectionStore.getState().clearSelection();
          useUiStateStore.getState().setSidebarProjectScopeKeys([...target.scopeKeys]);
        }, 0),
      );
    };

    // Critically damped spring from the release position and speed to `to`, never past it.
    const springTo = (from: number, velocity: number, to: number, onDone: () => void) => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(paintFrame);
      paintFrame = 0;
      const omega = SPRING_STIFFNESS;
      const x0 = from - to;
      const v0 = velocity * 1000; // px per second
      const start = performance.now();
      const step = (now: number) => {
        const t = (now - start) / 1000;
        const decay = Math.exp(-omega * t);
        let x = (x0 + (v0 + omega * x0) * t) * decay;
        const v = (v0 - omega * (v0 + omega * x0) * t) * decay;
        if (Math.sign(x) !== Math.sign(x0) && x0 !== 0) x = 0;
        place(to + x);
        if (Math.abs(x) < 0.5 && Math.abs(v) < 20) {
          place(to);
          onDone();
        } else frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    };

    const release = () => {
      const gesture = gestureRef.current;
      if (gesture.kind !== "tracking") return;
      const w = width();
      // Finger speed over the last ~80 ms, in px per ms.
      const last = gesture.samples.at(-1);
      const first = gesture.samples.find((sample) => last && last.t - sample.t <= 80);
      const speed =
        last && first && last.t > first.t ? (last.dx - first.dx) / (last.t - first.t) : 0;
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
        springTo(gesture.dx, speed, 0, finish);
        return;
      }
      springTo(gesture.dx, speed, -step * w, () => commit(target, step));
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
        track.style.willChange = "transform";
        const tracking: Extract<Gesture, { kind: "tracking" }> = {
          kind: "tracking",
          dx: 0,
          sign: Math.sign(gesture.sumX),
          tail: [],
          samples: [],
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
      gesture.samples = [...gesture.samples.slice(-7), { t: performance.now(), dx: gesture.dx }];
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
      cancelAnimationFrame(paintFrame);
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
      <div ref={rootRef} data-sidebar-spaces="" className="relative min-h-0 flex-1 overflow-clip">
        <div ref={trackRef} className="absolute inset-0">
          {spaces.map((space, position) => {
            const offset = circularOffset(position, index, spaces.length);
            const active = offset === 0;
            return (
              <div
                key={space.id}
                className="absolute inset-y-0 flex w-full flex-col"
                data-space-other={!active && spaces.length === 2 ? "" : undefined}
                inert={!active}
                aria-hidden={active ? undefined : true}
                style={{
                  left: `${offset * 100}%`,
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
      </div>
      <SpaceIndicator
        spaces={spaces}
        index={index}
        shown={currentId !== ALL_SPACE_ID && spaces.length > 1}
        onSelect={switchTo}
      />
      <SidebarChromeFooter isElectron={isElectron} />
    </>
  );
}

function SpaceIndicator(props: {
  readonly spaces: readonly SidebarSpace[];
  readonly index: number;
  readonly shown: boolean;
  readonly onSelect: (space: SidebarSpace) => void;
}) {
  // Collapses and fades instead of popping, e.g. when swiping back to All projects.
  return (
    <div
      inert={!props.shown}
      aria-hidden={props.shown ? undefined : true}
      // Only opacity and translate animate; the height changes once (before fading in, after
      // fading out), so the mounted sidebars above re-layout once instead of every frame.
      className={cn(
        "grid shrink-0 ease-out motion-reduce:transition-none",
        props.shown ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] translate-y-1.5 opacity-0",
      )}
      style={{
        transition: props.shown
          ? "opacity 220ms, translate 220ms"
          : "opacity 180ms, translate 180ms, grid-template-rows 0s 180ms",
      }}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="flex shrink-0 items-center justify-center gap-1 px-2 pt-1.5 pb-0.5">
          {props.spaces.map((space, position) => {
            const label =
              space.group?.displayName ?? (space.id === ALL_SPACE_ID ? "All projects" : "");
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
      </div>
    </div>
  );
}
