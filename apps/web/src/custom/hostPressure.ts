import type { HostPressureKind } from "@t3tools/contracts/resourceTelemetry";

/** Fork-only: CPU and disk-I/O overload notices are hidden; memory and disk-space ones stay. */
export const HIDDEN_HOST_PRESSURE_KINDS: ReadonlyArray<HostPressureKind> = ["cpu", "io"];
