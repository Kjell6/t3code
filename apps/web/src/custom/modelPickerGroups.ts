// Favorites and search list models under one heading per backend, so two
// copies of a model (OpenCode Go and OpenRouter) never need a cut-off label.
type GroupableModel = {
  readonly instanceId: string;
  readonly instanceDisplayName: string;
  readonly subProvider?: string | undefined;
};

const groupKeyOf = (model: GroupableModel) => `${model.instanceId}\u0000${model.subProvider ?? ""}`;

export const modelGroupLabel = (model: GroupableModel) =>
  model.subProvider ?? model.instanceDisplayName;

// Groups keep the order of their best entry, and models keep their rank inside a group.
export function groupModelsByBackend<T extends GroupableModel>(models: ReadonlyArray<T>): T[] {
  const groups = new Map<string, T[]>();
  for (const model of models) {
    const key = groupKeyOf(model);
    const group = groups.get(key);
    if (group) group.push(model);
    else groups.set(key, [model]);
  }
  return [...groups.values()].flat();
}

export function modelGroupStarts<T extends GroupableModel>(
  models: ReadonlyArray<T>,
  keyOf: (model: T) => string,
): Map<string, string> {
  const starts = new Map<string, string>();
  let previous: string | null = null;
  for (const model of models) {
    const group = groupKeyOf(model);
    if (group !== previous) starts.set(keyOf(model), modelGroupLabel(model));
    previous = group;
  }
  return starts;
}

export const countModelGroups = (models: ReadonlyArray<GroupableModel>) =>
  new Set(models.map(groupKeyOf)).size;
