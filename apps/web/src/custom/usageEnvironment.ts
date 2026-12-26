import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";

import { localEnvironmentIdAtom } from "../state/primaryEnvironment";

/**
 * Fork-only: the Usage page starts filtered to this machine. Other machines reuse the same
 * provider accounts under different API keys, which would otherwise show them three times.
 * Picking environments in the filter still works; null means all.
 */
export function useUsageEnvironmentSelection() {
  const localEnvironmentId = useAtomValue(localEnvironmentIdAtom) as EnvironmentId | null;
  const [choice, setChoice] = useState<ReadonlySet<EnvironmentId> | null | undefined>(undefined);
  const localOnly = localEnvironmentId ? new Set([localEnvironmentId]) : null;
  const selected = choice !== undefined ? choice : localOnly;
  return [selected, setChoice] as const;
}
