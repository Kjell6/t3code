/**
 * Fork-only: sidebar spaces, one per project that still has open (not settled) chats, plus
 * "All projects" first. The interactive sidebar publishes the list; `SidebarSpaces` renders one
 * full sidebar per space side by side and swipes between them.
 */
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";

export interface SidebarSpaceMode {
  /** The project scope this sidebar instance shows. */
  readonly scopeKeys: readonly string[];
  /** Only the space on screen is interactive; the others are inert previews. */
  readonly interactive: boolean;
}

export interface SidebarSpace {
  readonly id: string;
  readonly scopeKeys: readonly string[];
  /** Null for "All projects" and for a custom scope picked in the project menu. */
  readonly group: SidebarProjectSnapshot | null;
}

export const ALL_SPACE_ID = "all";
export const ALL_SPACE: SidebarSpace = { id: ALL_SPACE_ID, scopeKeys: [], group: null };

export const spaceIdOf = (scopeKeys: readonly string[]) =>
  scopeKeys.length === 0 ? ALL_SPACE_ID : scopeKeys.join("\n");

interface SpaceThread {
  readonly environmentId: string;
  readonly projectId: string;
  readonly archivedAt?: unknown;
  readonly settledOverride?: unknown;
  readonly updatedAt?: unknown;
}

/** "All projects", then every project with an open chat, most recently active first. */
export function computeOpenSpaces(
  threads: readonly SpaceThread[],
  projectGroups: readonly SidebarProjectSnapshot[],
): readonly SidebarSpace[] {
  const groupByProject = new Map<string, SidebarProjectSnapshot>();
  for (const group of projectGroups) {
    if (group.archived) continue;
    for (const ref of group.memberProjectRefs) {
      groupByProject.set(`${ref.environmentId}:${ref.projectId}`, group);
    }
  }
  const latest = new Map<string, { group: SidebarProjectSnapshot; at: number }>();
  for (const thread of threads) {
    if (thread.archivedAt != null || thread.settledOverride === "settled") continue;
    const group = groupByProject.get(`${thread.environmentId}:${thread.projectId}`);
    if (!group) continue;
    const parsed = Date.parse(String(thread.updatedAt ?? ""));
    const at = Number.isNaN(parsed) ? 0 : parsed;
    const current = latest.get(group.projectKey);
    if (!current || at > current.at) latest.set(group.projectKey, { group, at });
  }
  return [
    ALL_SPACE,
    ...[...latest.values()]
      .sort((a, b) => b.at - a.at)
      .map(({ group }) => ({ id: group.projectKey, scopeKeys: [group.projectKey], group })),
  ];
}

const signatureOf = (spaces: readonly SidebarSpace[]) =>
  spaces
    .map((space) =>
      [
        space.id,
        space.group?.displayName ?? "",
        JSON.stringify(space.group?.projectIcon ?? null),
      ].join("\u0000"),
    )
    .join("\u0001");

let current: readonly SidebarSpace[] = [ALL_SPACE];
let currentSignature = signatureOf(current);
let held = false;
let heldNext: readonly SidebarSpace[] | null = null;
const listeners = new Set<() => void>();

export const sidebarSpacesStore = {
  get: () => current,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** While a swipe runs, updates wait so the order cannot change under the fingers. */
  hold(on: boolean) {
    held = on;
    if (on || heldNext === null) return;
    const next = heldNext;
    heldNext = null;
    sidebarSpacesStore.set(next);
  },
  set(next: readonly SidebarSpace[]) {
    if (held) {
      heldNext = next;
      return;
    }
    const signature = signatureOf(next);
    if (signature === currentSignature) return;
    current = next;
    currentSignature = signature;
    for (const listener of listeners) listener();
  },
};
