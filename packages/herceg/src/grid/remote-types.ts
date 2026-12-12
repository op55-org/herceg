import type { Expression } from "../data/expression.ts";
import type { GroupKey } from "../data/groups.ts";
import type { GridRef } from "./base.ts";
import type { GridRecordQuery, RowKey } from "./query.ts";
import type { GridSourceError, RowsWindow, WindowRows } from "./source.ts";

/** One query's answer, as the model has read it. */
export interface Revision {
  readonly number: number;
  /**
   * Names the query's rows in refs (`GridRef.scope`): light, so a ref kept
   * (by a custom renderer, past the query or the model) holds no rows.
   */
  readonly token: { readonly revision: number };
  readonly query: GridRecordQuery;
  /** The fields its levels of groups group by, which name their key columns. */
  readonly by: readonly string[];
  snapshot: string | null;
  /** The first request is in flight: the others wait for the snapshot it starts. */
  starting: boolean;
  /**
   * The failure that said the source no longer has the snapshot (the
   * first), kept apart from later failures, which do not hide it: only a
   * refresh reads more.
   */
  expired: Error | null;
  /** Exports reading the snapshot, which keep it until the last of them ends. */
  holds: number;
  /** Whether the grid stopped reading it (a new query, a refresh, disposal): it is released once no export holds it. */
  ended: boolean;
  readonly lists: Map<string, List>;
  root: List;
}

/** A parent's rows or groups, as far as they are known. */
export interface List {
  readonly revision: Revision;
  readonly parent: GroupKey;
  readonly id: string;
  readonly depth: number;
  /** Whether it holds rows (not groups). */
  readonly leaf: boolean;
  /** The group whose rows or groups these are: its list and place there. */
  holder: { readonly list: List; readonly ordinal: number } | null;
  /**
   * Whether its place and length are held from the snapshot before a
   * refresh, until a window of its parent shows its group: it asks for no
   * rows meanwhile.
   */
  held: boolean;
  attached: boolean;
  /**
   * Its length, where known: as a window of it says, or else as its
   * group's count (`childCounts`) does, until a window of it estimates
   * the length.
   */
  total: number | null;
  /**
   * Its group's count (`childCounts`) until a window of it gives its total:
   * a window's total must be it, and the list never shows more rows.
   */
  counted: number | null;
  /** How far it has been read while its total is not known: the end of its furthest answer holding rows. */
  frontier: number;
  /** Rows shown before anything is known: as many as the last query's. */
  provisional: number;
  /**
   * About how many rows (or groups) it has, as its latest answer with an
   * estimate says (a list held for a refresh: as many as it showed); null
   * once its total is known.
   */
  estimate: number | null;
  /** Rows it holds at least, as a record located in it says. */
  least: number;
  readonly blocks: Map<number, Block>;
  /** Lists of its expanded groups, by their place. */
  children: List[];
  /** Each child's group row index within the list, and the rows the children up to it show. */
  heads: Float64Array;
  prefix: Float64Array;
  /** Rows the list shows, its children's too. */
  span: number;
}

/**
 * A block of a list: `blockSize` rows from `index × blockSize`, which one
 * request asks for and the source answers with a window of rows.
 */
export interface Block extends Refusable {
  readonly list: List;
  readonly index: number;
  state: "loading" | "loaded" | "failed" | "refused" | "aborted";
  controller: AbortController | null;
  data: RowsWindow | null;
  fields: WindowRows | null;
  /** Each record's place in the block, by key. */
  keys: Map<RowKey, number> | null;
  version: number;
  used: number;
  bytes: number;
  /** The condition of the selection, compiled for the block: null where only the source can say. */
  test: { selection: RemoteSelection; at: (row: number) => boolean | null } | null;
}

/**
 * What a block keeps of a source's refusal of its window alone
 * ("window-refused"): the refusal, and whether its rows have been out of
 * the rows the grid renders since (asked again as they come back).
 */
export interface Refusable {
  refusal: GridSourceError | null;
  away: boolean;
}

export type RemoteRef = GridRef & { readonly list: List; readonly ordinal: number };

/** A selection the model made of a group (or of every row), followed to show its groups selected. */
export interface Scope {
  readonly selection: RemoteSelection;
  /** The group's key path; null for every row. */
  readonly path: GroupKey | null;
  /** The query's filter and grouping fields then, as JSON: the scope holds while they do. */
  readonly filter: string;
  readonly by: string;
}

/**
 * Records chosen by key, or every row meeting `where` (as the source holds
 * them, now and later) or keyed in `include`, but none keyed in `except`.
 * @experimental
 */
export type RemoteSelection =
  | { readonly kind: "keys"; readonly keys: readonly RowKey[] }
  | {
      readonly kind: "matching";
      readonly where: Expression;
      readonly include: readonly RowKey[];
      readonly except: readonly RowKey[];
    };
