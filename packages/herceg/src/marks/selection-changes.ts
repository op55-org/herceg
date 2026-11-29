// What summaries highlighting a store's selection read of its changes,
// part of the selection followers' chunk (selection-followers.ts): counts
// kept per summary and membership (selected-counts.ts' items,
// rank-trees.ts' groups) move by the rows that left and joined since they
// last counted, as the membership's history (model/membership-changes.ts)
// tells them, and are counted again from the bytes where it cannot (more
// than an eighth of the rows changed, a reset, a table changed under them).

import {
  historyOf,
  type MembershipCursor,
  type MembershipHistory,
} from "../model/membership-changes.ts";
import type { Membership } from "../model/memberships.ts";

/** Where a consumer last counted a membership. */
export interface Follower {
  /** The membership's revision counted; NaN before the first count. */
  counted: number;
  history: MembershipHistory | null;
  cursor: MembershipCursor | null;
}

/** Releases what followers hold of histories once they are collected. */
const released = /* @__PURE__ */ new FinalizationRegistry<() => void>((release) => release());

/**
 * Rows a count from scratch reads a call, a multiple of 32: such counts
 * run once in many frames, and engines optimize a function called often
 * sooner than one long loop called rarely, much of which would run
 * unoptimized each time.
 */
export const CHUNK = 4096;

/** Work summaries' counts did, for tests and benchmarks: rows moved by changes, and counts from scratch. */
export const followWork = { moved: 0, rebuilds: 0 };

/**
 * What changed in `membership` since `follower` counted it, of a summary
 * built for table version `version`: nothing, the positions that left and
 * joined (of that version, ascending), or "rebuild" to count from the bytes.
 */
export function changesOf(
  follower: Follower,
  membership: Membership,
  version: number,
): "unchanged" | "rebuild" | { readonly left: Uint32Array; readonly joined: Uint32Array } {
  if (membership.revision === follower.counted) return "unchanged";
  const { history, cursor } = follower;
  if (!history || !cursor || cursor.version !== version) return "rebuild";
  const changes = history.changes(cursor);
  if (changes.kind === "unchanged") return "unchanged";
  if (changes.kind === "rebuild" || changes.dropped > 0 || changes.to.version !== version)
    return "rebuild";
  return changes;
}

/**
 * Notes that `follower` counted `membership` as it is now: from here on,
 * `changesOf` says what changed since. Takes the membership's history,
 * held while the follower is.
 */
export function counted(follower: Follower, membership: Membership): void {
  follower.counted = membership.revision;
  if (!follower.history) {
    follower.history = historyOf(membership);
    released.register(follower, follower.history.hold());
  }
  follower.cursor = follower.history.cursor();
}
