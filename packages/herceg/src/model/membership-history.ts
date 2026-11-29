// Memberships' histories (membership-changes.ts) load apart, the first time
// a consumer keeping counts follows a membership: coverage through lineage,
// or a summary highlighting a store's selection (a histogram's bins, a box
// plot's rank trees, a pie's slices). Charts that draw a selection's bytes
// as they are never load them, and no first chunk carries them, so the
// pages reading lineage and those drawing summaries share one copy. Until
// they have loaded, those consumers count again from the bytes at each
// change, which is what following the changes would give.

type Histories = typeof import("./membership-changes.ts");

let histories: Histories | undefined;
let loading: Promise<Histories> | undefined;

/** The histories once loaded; with `start` (a consumer follows a membership), loads them if not. */
export function membershipHistories(start = false): Histories | undefined {
  if (start && !histories && !loading)
    historiesLoaded().catch(() => {
      // A later change tries again; consumers count again until then.
    });
  return histories;
}

/**
 * Loads the histories, resolving once consumers read them: for code that
 * runs changes without yielding (tests, benchmarks) and must follow from
 * the first one.
 */
export function historiesLoaded(): Promise<Histories> {
  loading ??= import("./membership-changes.ts").then(
    (module) => {
      histories = module;
      return module;
    },
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}
