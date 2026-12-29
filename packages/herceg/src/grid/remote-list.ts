// The answer's tree: sparse sibling lists, their loaded windows, and the
// rows shown by expanded groups.

import { type GroupKey, groupId } from "../data/groups.ts";
import type { GridRef } from "./base.ts";
import { type GridRecordQuery, groupField } from "./query.ts";
import { abort, newRevision } from "./remote-blocks.ts";
import type { Block, GroupsWindow, List, RemoteRef, Revision } from "./remote-types.ts";
import { GridSourceError, type RowsWindow, valueAt } from "./source.ts";

/** A new revision of the query, showing `provisional` rows until the source says. */
export function start(
  number: number,
  query: GridRecordQuery,
  provisional: number,
  blockSize: number,
): Revision {
  const revision: Revision = {
    ...newRevision(number, query),
    by: (query.group?.by ?? []).map(groupField),
    blockSize,
    lists: new Map(),
    root: undefined as unknown as List,
  };
  revision.root = listOf(revision, [], null, null, provisional);
  return revision;
}

function listOf(
  revision: Revision,
  parent: GroupKey,
  holder: List["holder"],
  total: number | null,
  provisional: number,
): List {
  const depth = parent.length;
  const list: List = {
    revision,
    // A copy: a key path the caller changes later must not move the list.
    parent: Object.freeze([...parent]),
    id: groupId(parent),
    depth,
    leaf: depth === revision.by.length,
    holder,
    held: false,
    attached: true,
    total,
    counted: total,
    frontier: 0,
    provisional,
    estimate: null,
    least: 0,
    blocks: new Map(),
    children: [],
    heads: new Float64Array(0),
    prefix: new Float64Array(0),
    span: 0,
  };
  list.span = count(list);
  revision.lists.set(list.id, list);
  return list;
}

/** Shows the list of an expanded group at `ordinal` of `list`: as it was closed (`detach`), if it was in this snapshot. */
export function attach(list: List, ordinal: number, key: GroupKey, total: number | null): List {
  // A group shown at another place (a source whose places moved) leaves it.
  const elsewhere = list.revision.lists.get(groupId(key));
  if (elsewhere?.holder && (elsewhere.holder.list !== list || elsewhere.holder.ordinal !== ordinal))
    detach(elsewhere);
  let existing = list.children.find(({ holder }) => holder!.ordinal === ordinal);
  // Another group's list at that place is of where it was.
  if (existing && existing.id !== groupId(key)) {
    detach(existing);
    existing = undefined;
  }
  if (existing) {
    // A group located where a list was held for it is shown there.
    existing.held = false;
    if (existing.total === null && existing.counted === null && total !== null) {
      counted(existing, total);
      recount(existing);
    }
    return existing;
  }
  const { closed, lists } = list.revision;
  const holder = { list, ordinal };
  let child = closed.get(groupId(key));
  if (child) {
    closed.delete(child.id);
    lists.set(child.id, child);
    child.holder = holder;
    child.attached = true;
  } else child = listOf(list.revision, key, holder, total, 0);
  list.children = [...list.children, child].sort((a, b) => a.holder!.ordinal - b.holder!.ordinal);
  recount(child);
  return child;
}

/**
 * Holds in `into` (the root of a refresh's revision) the lists of `old`'s
 * expanded groups, and theirs below, at their places and as long as they
 * were, until windows of the new snapshot show where their groups are.
 */
export function hold(old: List, into: List) {
  for (const child of old.children) {
    const held = listOf(
      into.revision,
      child.parent,
      { list: into, ordinal: child.holder!.ordinal },
      null,
      count(child),
    );
    held.held = true;
    // An estimated length stays one until windows of the new snapshot say.
    if (child.estimate !== null) held.estimate = held.provisional;
    into.children.push(held);
    hold(child, held);
  }
  recount(into);
}

/**
 * Shows a held list where a window of its parent shows its group: at
 * `ordinal`, its group's count `total`. Its parent is counted again by the
 * caller, once every list the window places is placed.
 */
export function place(list: List, ordinal: number, total: number) {
  const parent = list.holder!.list;
  list.holder = { list: parent, ordinal };
  list.held = false;
  counted(list, total);
  parent.children.sort((a, b) => a.holder!.ordinal - b.holder!.ordinal);
  recount(list);
}

/**
 * Gives a list its group's count (`childCounts`): its length, unless its
 * windows estimate it (or those of the list held for it did), which the
 * count then bounds.
 */
function counted(list: List, count: number) {
  list.counted = count;
  if (list.estimate === null) list.total = count;
  filled(list);
}

/** Read up to its group's count, a list is that long: no row is past it. */
function filled(list: List) {
  if (list.total === null && list.counted !== null && list.frontier >= list.counted) {
    list.total = list.counted;
    list.counted = list.estimate = null;
  }
}

/** Refuses a window of `list` whose length disagrees with its other windows' or its group's count. */
export function checkLength(list: List, { total, offset, length }: RowsWindow): void {
  const most = bound(list);
  const fail = (problem: string) => {
    throw new GridSourceError("invalid-response", `The answer ${problem}`);
  };
  if (total !== null && most !== null && total !== most) fail("changed its list's total");
  if (total !== null && total < list.frontier)
    fail(`has a total of ${total}, short of the ${list.frontier} rows its list's answers held`);
  // An answer asked before the total was known may come after it.
  if (total === null && most !== null && offset + length > most)
    fail(`holds rows past ${most}, its list's total`);
}

/** Takes what a window of `list` says of its length. The caller then counts its rows again. */
export function takeLength(
  list: List,
  { total, estimate, offset, length }: Pick<RowsWindow, "total" | "estimate" | "offset" | "length">,
): void {
  if (total !== null) {
    list.total = total;
    list.counted = list.estimate = null;
  } else if (estimate !== undefined && (list.total === null || list.counted !== null)) {
    // Not once a window gave the total: an answer asked before may come
    // after it. A group's count gives way to its windows' estimate.
    list.total = null;
    list.estimate = estimate;
  }
  if (length > 0) list.frontier = Math.max(list.frontier, offset + length);
  filled(list);
}

/** The most rows a list has, as a window or its group's count says; null while neither has. */
export function bound(list: List): number | null {
  return list.total ?? list.counted;
}

/**
 * Stops showing a list and those below it, aborting their requests; where
 * `closed`, as their group collapses, keeping what they loaded for `attach`
 * to show again.
 */
export function detach(list: List, closed = false) {
  drop(list, closed);
  const holder = list.holder;
  if (holder?.list.attached) {
    holder.list.children = holder.list.children.filter((child) => child !== list);
    recount(holder.list);
  }
}

/** Forgets a list and those below it, or keeps their loaded blocks apart, each list's on its own. */
function drop(list: List, closed = false) {
  const { blocks, revision } = list;
  for (const child of list.children) drop(child, closed);
  for (const block of [...blocks.values()]) {
    abort(block);
    if (!closed || block.state !== "loaded") blocks.delete(block.index);
    // Compiled for the selection of now, which it would keep.
    block.test = null;
  }
  list.children = [];
  list.attached = false;
  revision.lists.delete(list.id);
  if (blocks.size > 0) revision.closed.set(list.id, list);
}

/** Counts the rows a list shows again, and those of the lists above it. */
export function recount(list: List) {
  for (let at: List | undefined = list; at; at = at.holder?.list) {
    const n = count(at);
    // Groups past the end (a total smaller than thought) are not shown.
    const gone = at.children.filter(({ holder }) => holder!.ordinal >= n);
    for (const child of gone) drop(child);
    if (gone.length > 0) at.children = at.children.filter((child) => child.attached);
    const heads = new Float64Array(at.children.length);
    const prefix = new Float64Array(at.children.length);
    let shown = 0;
    at.children.forEach((child, i) => {
      heads[i] = child.holder!.ordinal + shown;
      shown += child.span;
      prefix[i] = shown;
    });
    at.heads = heads;
    at.prefix = prefix;
    at.span = n + shown;
    if (!at.attached) break;
  }
}

/** The list and place of the row at `rowIndex`. */
export function at(root: List, rowIndex: number, length: number): { list: List; ordinal: number } {
  if (!(Number.isInteger(rowIndex) && rowIndex >= 0 && rowIndex < length))
    throw new RangeError(`Row ${rowIndex} is not among the grid's ${length} rows`);
  let list = root;
  let x = rowIndex;
  for (;;) {
    const { heads, prefix, children } = list;
    // The last child whose group row is before x.
    let [lo, hi] = [0, heads.length];
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (heads[mid]! < x) lo = mid + 1;
      else hi = mid;
    }
    const i = lo - 1;
    if (i >= 0 && x <= heads[i]! + children[i]!.span) {
      x -= heads[i]! + 1;
      list = children[i]!;
      continue;
    }
    return { list, ordinal: x - (i >= 0 ? prefix[i]! : 0) };
  }
}

/** The row index of place `ordinal` of an attached list. */
export function indexOf(list: List, ordinal: number): number {
  let index = 0;
  for (let at: List | null = list, place = ordinal; at; ) {
    const { children, prefix } = at;
    // Children whose groups come before the place.
    let [lo, hi] = [0, children.length];
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (children[mid]!.holder!.ordinal < place) lo = mid + 1;
      else hi = mid;
    }
    index += place + (lo > 0 ? prefix[lo - 1]! : 0);
    const holder: List["holder"] = at.holder;
    if (!holder) break;
    index += 1;
    at = holder.list;
    place = holder.ordinal;
  }
  return index;
}

/** A loaded group of a list by id: its place and how many children it has. */
export function findGroup(list: List, id: string): { ordinal: number; children: number } | null {
  for (const block of list.blocks.values()) {
    if (block.state !== "loaded") continue;
    const { length, offset, childCounts } = block.data as GroupsWindow;
    for (let row = 0; row < length; row++)
      if (groupId(groupPath(block, row)) === id)
        return { ordinal: offset + row, children: childCounts[row]! };
  }
  return null;
}

/**
 * Rows a list shows itself: its total, or as far as it is read and a
 * block more; before anything is read, as many as it showed before (a new
 * query's or refresh's), else a block. Never more than its group's count.
 */
export function count(list: List): number {
  if (list.total !== null) return list.total;
  const size = list.revision.blockSize;
  const ahead = list.frontier > 0 || list.provisional === 0 ? size : 0;
  // An estimate stands in for the last query's length, never for rows read or located.
  const shown = Math.max(list.estimate ?? list.provisional, list.least, list.frontier + ahead);
  return Math.min(shown, list.counted ?? shown);
}

/** Row `ordinal` of `list`'s ref: its id is the list's (a JSON array) and the ordinal after it. */
export function refOf(list: List, ordinal: number): RemoteRef {
  return { scope: list.revision.token, id: `${list.id}${ordinal}`, list, ordinal };
}

/**
 * Where a ref's row is: a model's ref says, and a light ref (a scope and an
 * id alone, as renderers' contexts give them) is found in `revision`, whose
 * token it must carry; null for a row of another query.
 */
export function locate(
  revision: Revision,
  ref: GridRef,
): { readonly list: List; readonly ordinal: number } | null {
  if ("list" in ref) return ref as RemoteRef;
  if (ref.scope !== revision.token || typeof ref.id !== "string") return null;
  const end = ref.id.lastIndexOf("]") + 1;
  const list = revision.lists.get(ref.id.slice(0, end));
  return list ? { list, ordinal: Number(ref.id.slice(end)) } : null;
}

/** Where place `ordinal` of `list` is loaded: its block, if it was asked for, and its row there. */
export function blockAt(list: List, ordinal: number): { block: Block | undefined; row: number } {
  const size = list.revision.blockSize;
  const index = Math.floor(ordinal / size);
  return { block: list.blocks.get(index), row: ordinal - index * size };
}

/**
 * The place whose window a row waits for: its own, or in a list held from
 * before a refresh, its holder's, whose window places the list.
 */
export function awaitedAt(list: List, ordinal: number): { list: List; ordinal: number } {
  let at = { list, ordinal };
  while (at.list.held) at = at.list.holder!;
  return at;
}

/** The key path of the group at row `row` of a loaded block of groups. */
export function groupPath({ list, data }: Block, row: number): GroupKey {
  return [...list.parent, valueAt(data!, list.revision.by[list.depth]!, row)];
}

/** How many records the group at row `row` of a loaded block of groups holds. */
export function groupSize({ data }: Block, row: number): number {
  return (data as GroupsWindow).rowCounts[row]!;
}

/** Whether `path` is `prefix` or below it. */
export function isPrefix(prefix: GroupKey, path: GroupKey): boolean {
  return prefix.length <= path.length && groupId(path.slice(0, prefix.length)) === groupId(prefix);
}

/** The record's key, or null for a source without keys. */
export function keyOf(block: Block, row: number, key: string | null) {
  return key === null ? null : valueAt(block.data!, key, row);
}
