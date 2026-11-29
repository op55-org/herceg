// When summaries highlighting a store's selection follow its changes rather
// than count its selected rows by a pass: from the first frame a chart draws
// with other bytes than its frame before, once the selection followers
// (selection-followers.ts) have loaded, which that frame starts. A first
// frame (a mount, a static export, server rendering) never loads them, and
// until they arrive summaries count by a pass, which draws the same.

import { addCompensated } from "../data/compensated.ts";
import { budgetRefusal } from "../model/budgets.ts";
import type { Membership } from "../model/memberships.ts";

export type Followers = typeof import("./selection-followers.ts");

let followers: Followers | undefined;
let loading: Promise<Followers> | undefined;

/** The followers once loaded; with `start` (a summary saw its selection change), loads them if not. */
export function selectionFollowers(start = false): Followers | undefined {
  if (start && !loading)
    followersLoaded().catch(() => {
      // A later change tries again; summaries count by a pass until then.
    });
  return followers;
}

/**
 * Loads the followers, resolving once summaries read them: for code that
 * changes selections without yielding (tests, benchmarks) and must follow
 * from the first change.
 */
export function followersLoaded(): Promise<Followers> {
  loading ??= import("./selection-followers.ts").then(
    (module) => {
      module.use({ addCompensated, budgetRefusal });
      followers = module;
      return module;
    },
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/** A frame's membership to follow, and what follows it. */
export interface Followed {
  readonly membership: Membership;
  readonly followers: Followers;
}

/**
 * Whether a summary follows a store selection's changes, frame by frame,
 * for each chart drawing it: a mark drawn by one chart, then exported by
 * another, draws the export's first frame by a pass.
 */
export class Following {
  readonly #drawn = new WeakMap<object, { bytes: Uint8Array; follows: boolean }>();

  /**
   * What follows `membership` for a frame `owner` (the chart drawing it;
   * none follows without) draws of `selected`, its bytes; undefined to
   * count them by a pass.
   */
  of(
    owner: object | undefined,
    selected: Uint8Array,
    membership: Membership | undefined,
  ): Followed | undefined {
    if (!owner) return undefined;
    let drawn = this.#drawn.get(owner);
    if (!drawn) {
      drawn = { bytes: selected, follows: false };
      this.#drawn.set(owner, drawn);
    }
    drawn.follows ||= membership !== undefined && drawn.bytes !== selected;
    drawn.bytes = selected;
    const loaded = drawn.follows && membership ? selectionFollowers(true) : undefined;
    return loaded && { membership: membership!, followers: loaded };
  }
}
