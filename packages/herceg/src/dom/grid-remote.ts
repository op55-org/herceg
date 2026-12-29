// A remote grid in the page (`herceg/grid/remote`): the DOM grid of grid.ts
// over a remote grid model, with what loading adds. Rows still loading are
// placeholders marked busy (`aria-busy`), the grid itself too while it waits
// for its query's first rows; rows that failed say so, and a notice under
// the grid offers to try again. While a new sort or filter waits for its rows,
// the rows drawn before stay, dimmed: the model knows them no more, so they
// are a picture alone (inert), and no press or key reaches a row through
// them. Failures and the model's refusals are announced once each through the
// grid's live region, which is outside the busy grid so announcements are not
// held back. A remote pivot's grid (grid-remote-pivot.ts) loads its rows so
// too, and adds its own words; it keeps none for a new sort or filter.

import type { Schema } from "../data/table.ts";
import type { GridRef, ShownRow } from "../grid/base.ts";
import type { GridMessages } from "../grid/messages.ts";
import type { RemoteGridModel, RemoteGridRow, RemoteGridStatus } from "../grid/remote.ts";
import type { RemotePivotModel } from "../grid/remote-pivot.ts";
import { COARSE, TOUCH_SIZE } from "./control-size.ts";
import { CELL_KEYS, Grid, type GridExtras, type GridOptions, HEADER_KEYS } from "./grid.ts";
import { endAbove, endListening, newDiv, setAttribute } from "./grid-place.ts";

/** @experimental */
export interface RemoteGridOptions<S extends Schema = Schema>
  extends Omit<GridOptions<S, RemoteGridModel<S>>, "model"> {
  /** What the grid shows, made with `createRemoteGridModel`; the application owns it. */
  model: RemoteGridModel<S>;
}

/**
 * A remote grid (`createRemoteGrid`): a `Grid` whose model is a remote grid model.
 * @experimental
 */
export type RemoteGrid<S extends Schema = Schema> = Grid<S, RemoteGridModel<S>>;

const INSTRUCTIONS = `Rows load as they come into view. ${CELL_KEYS} Space selects a row, Shift with arrow keys selects a range of rows already loaded, Control A selects every row matching the query, and Escape clears the selection. ${HEADER_KEYS}.`;
const GROUP_INSTRUCTIONS =
  " Rows are grouped. Enter on a group expands or collapses it, and Space selects the rows matching it. On a row's first cell, Right Arrow expands a group, Left Arrow collapses it, and Left Arrow on a collapsed group or a group's row goes to the group holding it.";

/**
 * How opaque rows from before a new sort or filter are: plain text keeps a
 * contrast of 5 or more in every built-in theme, in selected rows too. They
 * dim after a moment, so an answer that comes at once causes no flicker.
 */
const DIMMED = 0.7;

const CSS = `.herceg-grid [data-state] [aria-colindex]{color:var(--hg-muted)}
.herceg-grid [data-state=failed] [aria-colindex="1"],.herceg-grid [data-state=refused] [aria-colindex="1"]{font-style:italic}
.herceg-grid [data-outdated]{opacity:${DIMMED};transition:opacity 150ms 100ms}
@media (prefers-reduced-motion:reduce){.herceg-grid [data-outdated]{transition-duration:0s}}
.herceg-grid .hg-status{position:absolute;left:0;right:0;bottom:0;z-index:3;display:flex;gap:8px;align-items:center;padding:4px 8px;background:var(--hg-surface);border-top:1px solid var(--hg-rule)}
.herceg-grid .hg-status[hidden],.herceg-grid .hg-status [hidden]{display:none}
.herceg-grid .hg-status button{font:inherit}
@media ${COARSE}{.herceg-grid .hg-status button{min-width:${TOUCH_SIZE}px;min-height:${TOUCH_SIZE}px}}`;

/**
 * A remote grid in `container`, which should have a height; see `Grid`.
 * @experimental
 */
export function createRemoteGrid<S extends Schema>(
  container: HTMLElement,
  options: RemoteGridOptions<S>,
): RemoteGrid<S> {
  return new Grid(
    container,
    options as GridOptions<S, RemoteGridModel<S>>,
    new LoadingRows(container.ownerDocument, options.model as unknown as RemoteGridModel, RECORDS),
  );
}

/** What a kind of remote grid says: its maker in messages, its keyboard instructions, and a note of its own. */
export interface LoadingWords {
  readonly kind: "remote" | "remote pivot";
  readonly maker: string;
  instructions(grouped: boolean): string;
  /** Why it refuses custom renderers, where it does. */
  readonly refuseCells?: string;
  /** What failed blocks could not load, with the source's sentence; rows by default. */
  someFailed?(messages: GridMessages, reason: string): string;
  /** What the notice says while the grid holds it (a pivot's keys left out), announced as it changes. */
  note?(): string | null;
}

const RECORDS: LoadingWords = {
  kind: "remote",
  maker: "createRemoteGrid",
  instructions: (grouped) => (grouped ? INSTRUCTIONS + GROUP_INSTRUCTIONS : INSTRUCTIONS),
};

/** What loading adds to the DOM grid: busy and failed rows, the notice, and announcements. */
export class LoadingRows implements GridExtras {
  readonly kind: "remote" | "remote pivot";
  readonly maker: string;
  readonly refuseCells: string | undefined;
  static readonly css = CSS;
  readonly css: string = CSS;
  protected readonly model: RemoteGridModel | RemotePivotModel;
  readonly #words: LoadingWords;
  readonly #notice: HTMLDivElement;
  readonly #text: HTMLSpanElement;
  readonly #button: HTMLButtonElement;
  readonly #note: HTMLSpanElement;
  /** The failure and its words, the message, and the note last announced. */
  #said: { error: Error | null; failure: string; message: number; note: string | null } = {
    error: null,
    failure: "",
    message: 0,
    note: null,
  };
  /** Refusals of windows announced: each once, though an older one may show again. */
  readonly #refusals = new WeakSet<Error>();
  #scroller: HTMLElement | null = null;
  /** Ended as the grid is destroyed: the page may keep the button, which must not keep the model. */
  readonly #listening = new AbortController();

  constructor(document: Document, model: RemoteGridModel | RemotePivotModel, words: LoadingWords) {
    this.model = model;
    this.#words = words;
    this.kind = words.kind;
    this.maker = words.maker;
    this.refuseCells = words.refuseCells;
    const notice = newDiv(document, "hg-status");
    notice.hidden = true;
    // The notice's sentences and the grid's own note each in an element a page can style.
    const span = (name: string) => {
      const element = document.createElement("span");
      element.className = name;
      element.hidden = true;
      return element;
    };
    this.#text = span("hg-status-text");
    const button = document.createElement("button");
    button.type = "button";
    const click = () => {
      // The button hides as rows load: the focus goes back to the grid, in
      // view (the grid shows its focused cell when it gets the focus), moved
      // before trying again. A refresh takes the focus to the header and back
      // to its record, so its row stays; a header's focus may be waiting to
      // go back to its record, and the totals row is always in view, so
      // both are left alone. A pivot's waits for none: its header and totals
      // row move to a column in view, as the cells that failed may be far
      // from the one focused.
      const focus = model.focus;
      const refreshing =
        (model.status.error as { code?: string } | null)?.code === "snapshot-expired";
      const totals =
        focus !== null && model.totalsRow !== null && focus.rowIndex === model.rowCount;
      const body = focus !== null && focus.rowIndex >= 0 && !totals;
      if (focus && (body || this.kind === "remote pivot")) {
        const height = model.rowHeight;
        const first = Math.min(model.rowCount - 1, Math.ceil(model.top / height));
        const last = Math.floor((model.top + model.viewportHeight) / height) - 1;
        const away = focus.rowIndex < first || focus.rowIndex > last;
        const rowIndex = body && away && !refreshing ? first : focus.rowIndex;
        const column = shownColumn(model, focus.columnIndex) ?? focus.column;
        if (rowIndex !== focus.rowIndex || column !== focus.column)
          model.focusCell(rowIndex, column, { reveal: false });
      }
      model.retry();
      this.#scroller?.focus({ preventScroll: true });
    };
    button.addEventListener("click", click, { signal: this.#listening.signal });
    this.#button = button;
    // What failed for want of an answer is asked for again as the page comes back online.
    const online = () => model.reconnected();
    document.defaultView?.addEventListener("online", online, { signal: this.#listening.signal });
    this.#note = span("hg-status-note");
    notice.append(this.#text, button, this.#note);
    this.#notice = notice;
    // Its box may change where the grid draws nothing: a pointer, or a font, that changes.
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => {
        // In a frame of its own: the rows' new height is the grid's observer's to hear.
        requestAnimationFrame(() => {
          if (this.#scroller && !this.#listening.signal.aborted) endAbove(notice, this.#scroller);
        });
      });
      observer.observe(notice);
      this.#listening.signal.addEventListener("abort", () => observer.disconnect());
    }
  }

  instructions(grouped: boolean): string {
    return this.#words.instructions(grouped);
  }

  /**
   * The list's estimated length while the source knows it only roughly:
   * "About 300,000 rows." Where an expanded group's list is estimated and
   * the query's is not, the grid's rows: "About 101,025 rows."
   */
  summary(): string | null {
    const model = this.model;
    const { estimate } = model.status;
    const count = estimate ?? model.estimatedRowCount;
    if (count === null) return null;
    const of = estimate !== null && model.grouped ? "groups" : "rows";
    return (
      model.messages.estimate?.({ count, of }) ??
      `About ${count.toLocaleString(model.locale)} ${of}.`
    );
  }

  destroy(): void {
    endListening(this.#listening);
    (this.model as Partial<RemoteGridModel>).drew?.(true);
  }

  rowCount(): number | null {
    return this.model.exactRowCount;
  }

  /** A loaded row from before a new sort or filter stays, but where the focus is: that row says it is loading. */
  stays(element: HTMLElement, ref: GridRef, index: number): boolean {
    const { model } = this;
    return (
      ref.scope === (model as RemoteGridModel).outdated &&
      !element.dataset.state &&
      model.focus?.rowIndex !== index
    );
  }

  row(element: HTMLElement, row: ShownRow, stays: boolean): void {
    const state =
      row.kind === "placeholder" ? (row as RemoteGridRow & { kind: "placeholder" }).state : "";
    setAttribute(element, "data-state", stays ? "" : state);
    setAttribute(element, "data-outdated", stays ? "true" : "");
    setAttribute(element, "aria-busy", state === "loading" ? "true" : undefined);
  }

  drawn(scroller: HTMLElement, sorted: string): string {
    const root = scroller.parentElement!;
    const notice = this.#notice;
    if (notice.parentElement !== root) root.append(notice);
    this.#scroller = scroller;
    const model = this.model;
    (model as Partial<RemoteGridModel>).drew?.();
    const status = model.status;
    // Busy while the first rows of a query load; rows loading later are busy themselves.
    const busy = status.starting || (model as RemoteGridModel).outdated;
    setAttribute(scroller, "aria-busy", busy ? "true" : undefined);
    const note = this.#words.note?.() ?? null;
    const failure = this.#failure(status);
    this.#show(status, failure, note);
    // Measured each frame: the grid draws one whenever it is resized, which can wrap the notice's text.
    endAbove(notice, scroller);
    const said = this.#said;
    let text = sorted;
    const add = (more: string) => {
      text += (text && (/[.!?]$/.test(text) ? " " : ". ")) + more;
    };
    // A failure is announced in the notice's words, again where they change.
    if (status.error && (status.error !== said.error || failure !== said.failure)) add(failure);
    // A window the source refused on its own is announced in its words alone.
    if (status.refused && !this.#refusals.has(status.refused)) {
      this.#refusals.add(status.refused);
      add(status.refused.message);
    }
    const message = model.message;
    if (message && message.count !== said.message) add(message.text);
    if (note && note !== said.note) add(note);
    this.#said = { error: status.error, failure, message: message?.count ?? 0, note };
    return text;
  }

  /**
   * What the notice says of a failure, and the grid announces: the rows
   * changed where they live (an expired snapshot, which a refresh reads
   * again), the source refused the query, or some rows or the totals
   * could not load, with the source's sentence; empty without one.
   */
  #failure({ error, failed, totals }: RemoteGridStatus): string {
    if (error === null && failed === 0) return "";
    const words = this.model.messages;
    const reason = error?.message ?? "";
    const code = (error as { code?: string } | null)?.code;
    return code === "snapshot-expired"
      ? (words.rowsChanged ?? "The rows changed where they live.")
      : final(code)
        ? (words.queryRefused?.(reason) ?? `The source refused the query: ${reason}`)
        : failed === 0 && totals === "failed"
          ? (words.totalsFailed?.(reason) ?? `The totals could not load: ${reason}`)
          : (this.#words.someFailed?.(words, reason) ??
            words.someRowsFailed?.(reason) ??
            `Some rows could not load: ${reason}`);
  }

  /**
   * Shows the notice while blocks failed, under the grid's rows rather than
   * over them, with a button to try again (to refresh, past an expired
   * snapshot); none for refusals trying again cannot change. A window the
   * source refused on its own, in the rows the grid renders, shows its
   * words alone, before any failure's; it is asked again as its rows come
   * back into view, not by the button. A note of the grid's own shows in
   * it too, while the grid has one.
   */
  #show(status: RemoteGridStatus, failure: string, note: string | null) {
    const { error, refused } = status;
    this.#notice.hidden = !failure && refused === null && note === null;
    write(this.#note, note ?? "");
    const code = (error as { code?: string } | null)?.code;
    const words = this.model.messages;
    write(this.#text, [refused?.message, failure].filter(Boolean).join(" "));
    this.#button.hidden = !failure || final(code);
    const label =
      code === "snapshot-expired" ? (words.refresh ?? "Refresh") : (words.tryAgain ?? "Try again");
    if (this.#button.textContent !== label) this.#button.textContent = label;
  }
}

/** Whether a failure is the source refusing the query: trying again cannot change it. */
function final(code: string | undefined): boolean {
  return code === "invalid-query" || code === "unsupported-query" || code === "schema-changed";
}

/** Writes an element's text where it changed, hidden while it has none. */
function write(element: HTMLElement, text: string) {
  if (element.textContent !== text) element.textContent = text;
  element.hidden = !text;
}

/**
 * The id of the first column wholly in view when the column at
 * `columnIndex` is scrolled away (columns held at an edge always show), or
 * undefined when it is in view.
 */
function shownColumn(
  model: RemoteGridModel | RemotePivotModel,
  columnIndex: number,
): string | undefined {
  const layout = model.columnLayout;
  const column = layout[columnIndex];
  if (!column || column.pinned !== null) return undefined;
  const held = (side: "left" | "right") =>
    layout.filter(({ pinned }) => pinned === side).reduce((sum, { width }) => sum + width, 0);
  const start = model.left + held("left");
  const end = model.left + model.viewportWidth - held("right");
  const inView = ({ x, width }: { x: number; width: number }) => x >= start && x + width <= end;
  if (inView(column)) return undefined;
  return layout.find((other) => other.pinned === null && inView(other))?.id;
}
