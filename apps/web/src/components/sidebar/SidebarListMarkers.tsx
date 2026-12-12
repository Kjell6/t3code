import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { Popover, PopoverPopup } from "../ui/popover";
import {
  animateSidebarLayoutChanges,
  sidebarMarkerId,
  type SidebarListMarker,
} from "../Sidebar.logic";
import { SIDEBAR_SORTABLE_DRAG_DISABLED } from "./SidebarThreadRow";

function SortableSidebarMarker(props: {
  marker: SidebarListMarker;
  className?: string;
  children?: ReactNode;
  revealOverflow?: boolean;
  "data-testid"?: string;
}) {
  const { node, setNodeRef, transform, transition } = useSortable({
    id: sidebarMarkerId(props.marker),
    disabled: SIDEBAR_SORTABLE_DRAG_DISABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the projected drop box inside the scroll viewport as drag transforms move it
  useLayoutEffect(() => {
    if (props.revealOverflow && transform?.y !== undefined) {
      node.current?.firstElementChild?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [node, props.revealOverflow, transform?.y]);
  return (
    <li
      ref={setNodeRef}
      data-thread-selection-safe
      // Electron's fallback edit menu would offer a document-wide Select All here.
      onContextMenu={(event) => event.preventDefault()}
      data-testid={props["data-testid"]}
      className={cn("list-none", props.className)}
      style={{
        transform: CSS.Translate.toString(transform),
        transition: props.marker.endsWith("-placeholder") ? "none" : transition,
        visibility: transform?.scaleY === 0 ? "hidden" : undefined,
      }}
    >
      {props.children}
    </li>
  );
}

export function SidebarSectionPlaceholder(props: {
  marker: "active-placeholder" | "settled-placeholder";
  label: string;
  showHint: boolean;
  isDropTarget: boolean;
}) {
  return (
    <SortableSidebarMarker
      marker={props.marker}
      data-testid={`sidebar-${props.marker}`}
      className="relative mx-0.5 -mb-px h-0"
      // Revealing on every drag scrolls the list out from under the pointer.
      revealOverflow={
        props.marker === "settled-placeholder" && props.showHint && props.isDropTarget
      }
    >
      {props.showHint ? (
        <div
          className={cn(
            "absolute inset-x-0 top-0 flex h-9 items-center justify-center rounded-md border border-dashed border-sidebar-foreground/25 text-xs text-sidebar-foreground/80",
            props.isDropTarget && "border-primary/40 bg-primary/5 text-primary",
          )}
        >
          {props.label}
        </div>
      ) : null}
    </SortableSidebarMarker>
  );
}

export function SidebarDragBoundary(props: {
  marker: "pinned-header" | "pinned-divider";
  label: string;
  visible: boolean;
  isDropTarget: boolean;
}) {
  return (
    <SortableSidebarMarker
      marker={props.marker}
      data-testid={`sidebar-${props.marker}`}
      className={cn("pointer-events-none relative mx-0.5 -mb-px", props.visible ? "h-6" : "h-0")}
    >
      {props.visible ? (
        <div className="sidebar-drag-boundary-label absolute inset-x-2 top-1 flex h-4 items-center gap-2">
          <span
            className={cn(
              "shrink-0 text-xs font-medium",
              props.isDropTarget ? "text-primary" : "text-sidebar-foreground/80",
            )}
          >
            {props.label}
          </span>
          <span
            aria-hidden
            className={cn(
              "h-px flex-1",
              props.isDropTarget ? "bg-primary/50" : "bg-sidebar-foreground/25",
            )}
          />
        </div>
      ) : null}
    </SortableSidebarMarker>
  );
}

export type SidebarSectionPreviewItem = {
  readonly key: string;
  readonly title: string;
  /** Groups the list by project; consecutive items with the same key share a header. */
  readonly projectKey: string;
  readonly projectLabel: string;
  readonly projectIcon: ReactNode;
  readonly wake: string | null;
  readonly onSelect: () => void;
};

const PREVIEW_OPEN_DELAY_MS = 400;
const PREVIEW_CLOSE_DELAY_MS = 180;

export function SidebarSectionHeader(props: {
  marker: "working-header" | "snoozed-header" | "settled-header";
  label: string;
  /** A muted trailing count. */
  count: number;
  className?: string;
  dragging?: boolean;
  isDropTarget?: boolean;
  toggle: { expanded: boolean; onToggle: () => void };
  /** Hovering the collapsed header lists its threads, so picking one needs no expand. */
  preview?: {
    readonly items: ReadonlyArray<SidebarSectionPreviewItem>;
    readonly emptyLabel: string;
  };
}) {
  const shelf =
    props.marker === "working-header"
      ? "working"
      : props.marker === "snoozed-header"
        ? "snoozed"
        : "settled";
  const previewEnabled = props.preview !== undefined && !props.toggle.expanded && props.count > 0;
  const [previewOpen, setPreviewOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);

  const clearOpen = () => {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
  };
  const clearClose = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  // Timers live outside React, so they are cleared when the header goes away.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps hover timers in step with mount: clears them on unmount, nothing else
  useEffect(
    () => () => {
      if (openTimer.current !== null) window.clearTimeout(openTimer.current);
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    },
    [],
  );

  // Expanding shows the threads in place, so the flyout has nothing left to offer.
  const previewShows = previewEnabled && previewOpen;
  // Same project, same header: the list reads like the sidebar's project groups.
  const previewGroups: Array<{
    key: string;
    label: string;
    icon: ReactNode;
    items: SidebarSectionPreviewItem[];
  }> = [];
  for (const item of props.preview?.items ?? []) {
    const last = previewGroups.at(-1);
    if (last !== undefined && last.key === item.projectKey) last.items.push(item);
    else
      previewGroups.push({
        key: item.projectKey,
        label: item.projectLabel,
        icon: item.projectIcon,
        items: [item],
      });
  }
  const armPreviewOpen = () => {
    if (!previewEnabled) return;
    clearClose();
    clearOpen();
    openTimer.current = window.setTimeout(() => setPreviewOpen(true), PREVIEW_OPEN_DELAY_MS);
  };
  const armPreviewClose = () => {
    if (!previewEnabled) return;
    clearOpen();
    clearClose();
    closeTimer.current = window.setTimeout(() => setPreviewOpen(false), PREVIEW_CLOSE_DELAY_MS);
  };

  return (
    <SortableSidebarMarker
      marker={props.marker}
      data-testid={`sidebar-${props.marker}`}
      className={cn("relative mx-0.5 h-8", props.className)}
    >
      <div ref={anchorRef} onPointerEnter={armPreviewOpen} onPointerLeave={armPreviewClose}>
        <CollapsibleSectionHeader
          data-sidebar-row={props.count > 0 ? `shelf:${shelf}` : undefined}
          onClick={
            props.count > 0
              ? () => {
                  setPreviewOpen(false);
                  props.toggle.onToggle();
                }
              : undefined
          }
          expanded={props.count > 0 ? props.toggle.expanded : undefined}
          tone={props.isDropTarget ? "accent" : props.dragging ? "emphasized" : "muted"}
          data-testid={props.count > 0 ? `sidebar-${shelf}-shelf-toggle` : undefined}
          accessory={<span className="font-normal tabular-nums">{props.count}</span>}
        >
          {props.label}
        </CollapsibleSectionHeader>
      </div>
      {previewEnabled ? (
        <Popover
          open={previewShows}
          onOpenChange={(open) => {
            if (!open) setPreviewOpen(false);
          }}
        >
          <PopoverPopup
            side="right"
            align="start"
            sideOffset={6}
            width="md"
            padding="none"
            anchor={anchorRef}
            onPointerEnter={clearClose}
            onPointerLeave={armPreviewClose}
          >
            <div className="flex max-h-[min(60vh,22rem)] flex-col gap-1 overflow-y-auto p-1">
              {previewGroups.length > 0 ? (
                previewGroups.map((group) => (
                  <div key={group.key} className="flex flex-col gap-px">
                    <span className="flex items-center gap-1.5 px-2 pt-1.5 pb-1 text-2xs font-medium text-muted-foreground">
                      {group.icon}
                      <span className="min-w-0 truncate">{group.label}</span>
                    </span>
                    {group.items.map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          setPreviewOpen(false);
                          item.onSelect();
                        }}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-md ps-4 pe-2 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-foreground/8 focus-visible:bg-foreground/8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
                      >
                        <span className="min-w-0 flex-1 truncate">{item.title}</span>
                        {item.wake !== null ? (
                          <span className="shrink-0 text-xs text-info-foreground tabular-nums">
                            {item.wake}
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                ))
              ) : (
                <span className="px-2 py-1.5 text-xs text-muted-foreground">
                  {props.preview?.emptyLabel ?? ""}
                </span>
              )}
            </div>
          </PopoverPopup>
        </Popover>
      ) : null}
    </SortableSidebarMarker>
  );
}
