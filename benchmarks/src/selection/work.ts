// What summaries' counts did while following a store's selection. run.ts
// points this module at the tree's own counters (marks/selection-changes.ts'
// `followWork`, once the selection followers have loaded) where the tree has
// them; trees without them read none.

export const followWork = (): { readonly moved: number; readonly rebuilds: number } | undefined =>
  undefined;
