// Tree items' labels written by `content`, in a style, or turned along a
// radius (marks/tree-labels.ts says which a mark asks for): each part
// written (a field of the path naming the item or its ancestor at that
// level, another field's value that the item's rows share, the item's value, each
// number in its part's format, and nothing for items of other levels than
// its own, where it gives one), set in its look as a block, and lowered to
// text items. Loaded with the feature compiler, which hands it to the tree
// marks that ask (`TreeTextUser`), so plain names cost charts nothing. It
// imports nothing of the chart's at run time: a module both imported would
// move to a chunk of its own (see model/guides.ts, `GUIDE_KIT`).

import type { Table } from "../../data/table.ts";
import type { ItemText } from "../../fields/chart.ts";
import { formatWriter } from "../../format/patterns.ts";
import type { FeatureKit } from "../../model/features.ts";
import type { TextItem } from "../../scene/scene.ts";
import type { FormatSpec, PartStyle } from "../../spec/spec.ts";
import type { ResolvedHalo, TextPaint } from "../../style/style.ts";
import type { LayoutFrame } from "../layout-mark.ts";
import type { TreeView } from "../tree-data.ts";
import { type PartText, partText } from "./part-text.ts";

/** A label's parts as written for one item, each in its style. */
export type WrittenParts = readonly { text: string; style: PartStyle | undefined }[];

/**
 * Writes a label's parts for node `node` of `view`, valued `value`,
 * numbers for `locale`; `row` gives a row whose value of a field all of the
 * node's rows share. With
 * the chart's field displays, fields' values (the tree's names among them,
 * `view`'s raw) are written as `text` writes them, and the value without a
 * format of its own as `amount` does.
 */
export type ContentWriter = (
  view: TreeView,
  node: number,
  value: number,
  row: (field: string) => number | undefined,
  locale: string | undefined,
  text?: ItemText,
  amount?: (value: number) => string,
) => WrittenParts;

/** What tree marks draw their labels of parts and styles with. */
export interface TreeText {
  /**
   * Writes `content` (checked by the mark for its parts' kinds and fields)
   * for items of a tree of `table` named by `path`, or by `node`'s fields;
   * `at` names it in errors, which its formats' patterns throw now.
   */
  writer(
    content: readonly unknown[],
    table: Table,
    path: readonly string[] | undefined,
    node: { node: string; parent: string } | undefined,
    at: string,
  ): ContentWriter;
  /** `parts` set as a block in `paint`, each part in its style (colors read as the frame reads them). */
  block(parts: WrittenParts, paint: TextPaint, frame: LayoutFrame): PartText;
  /**
   * The text items drawing `block` in `paint` with its middle at (`x`,
   * `y`), its lines aligned as `anchor` says, turned `angle` degrees
   * clockwise about that point, over `halo`.
   */
  items(
    block: PartText,
    x: number,
    y: number,
    angle: number,
    paint: TextPaint,
    anchor: TextItem["anchor"],
    halo: ResolvedHalo | undefined,
  ): TextItem[];
}

/** A mark that draws its labels with `TreeText` once the feature compiler hands it over. */
export interface TreeTextUser {
  useTreeText(text: TreeText): void;
}

export function treeText(kit: FeatureKit): TreeText {
  return {
    writer: (content, table, path, node, at) => writer(kit, content, table, path, node, at),
    block: (parts, paint, frame) =>
      partText(
        kit,
        parts.map(({ text, style }, i) => ({
          text,
          style: style && frame.read(style, `labels.content[${i}].style`),
        })),
        paint,
        frame.measure,
      ),
    items(block, x, y, angle, paint, anchor, halo) {
      const items = block.items(block.box(x, y, "middle", paint), anchor, paint, halo);
      if (!angle) return items;
      const turn = (angle * Math.PI) / 180;
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      // Each item turns about its own point, moved where the block's turn takes it.
      return items.map((item) => {
        const [dx, dy] = [item.x - x, item.y - y];
        const [px, py] = [x + dx * cos - dy * sin, y + dx * sin + dy * cos];
        const box = item.box && {
          ...item.box,
          x: item.box.x + px - item.x,
          y: item.box.y + py - item.y,
        };
        return { ...item, x: px, y: py, angle, ...(box && { box }) };
      });
    },
  };
}

/**
 * A field's value on one line, as plain names are (`oneLineText` in
 * layout/text.ts, not imported for the reason above): only literal text
 * breaks a label's lines, so treemaps can size parents' strips from it.
 */
const oneLine = (text: string) => (text.includes("\n") ? text.replaceAll("\n", " ") : text);

/** One part's writer (see `ContentWriter`). */
type PartWriter = (...item: Parameters<ContentWriter>) => string;

function writer(
  kit: FeatureKit,
  content: readonly unknown[],
  table: Table,
  path: readonly string[] | undefined,
  tree: { node: string; parent: string } | undefined,
  at: string,
): ContentWriter {
  // Numbers written as a part's format says, for the frame's locale; patterns checked now.
  const number = (format: FormatSpec | undefined, where: string) => {
    const make = (locale: string | undefined) =>
      format
        ? formatWriter(kit, format, false, "UTC", locale, `${where}.format`)
        : (v: number) => kit.formatNumber(v, locale);
    let made = { locale: undefined as string | undefined, write: make(undefined) };
    return (value: number, locale: string | undefined) => {
      if (made.locale !== locale) made = { locale, write: make(locale) };
      return made.write(value);
    };
  };
  const styles: (PartStyle | undefined)[] = [];
  const writerOf = (part: unknown, i: number): PartWriter => {
    if (typeof part === "string") return () => part;
    const where = `${at}[${i}]`;
    const spec = part as { field?: string; value?: true; format?: FormatSpec; style?: PartStyle };
    styles[i] = spec.style;
    if (spec.value) {
      const write = number(spec.format, where);
      // Without a format of its own, as the value field's display writes it.
      return (_view, _node, value, _row, locale, _text, amount) =>
        Number.isFinite(value)
          ? !spec.format && amount
            ? amount(value)
            : write(value, locale)
          : "";
    }
    const field = spec.field!;
    // A name of the tree, a value of this field, through its display where the chart has one.
    const name = (value: string, text: ItemText | undefined) =>
      oneLine(text?.value(field)?.(value) ?? value);
    const level = path?.indexOf(field) ?? -1;
    if (level >= 0)
      return (view, node, _value, _row, _locale, text) => {
        // The item's own name at its level, an ancestor's below it, nothing above.
        const depth = view.prefix.length + view.tree.depth[node]!;
        if (depth <= level) return "";
        if (level < view.prefix.length) return name(view.prefix[level]!, text);
        let at = node;
        while (view.prefix.length + view.tree.depth[at]! > level + 1) at = view.tree.parent[at]!;
        return name(view.tree.names[at]!, text);
      };
    // A drilled view's root keeps its name; the whole tree's has none.
    if (field === tree?.node)
      return (view, node, _value, _row, _locale, text) => name(view.tree.names[node]!, text);
    if (field === tree?.parent)
      return (view, node, _value, _row, _locale, text) => {
        const parent = view.tree.parent[node]!;
        if (parent >= 0) return name(view.tree.names[parent]!, text);
        // A drilled view's root: its parent is the step before it on the path.
        return view.prefix.length > 1 ? name(view.prefix.at(-2)!, text) : "";
      };
    const write = table.kind(field) === "number" ? number(spec.format, where) : undefined;
    return (_view, _node, _value, row, locale, text) => {
      const at = row(field);
      const read = at === undefined ? null : table.value(field as never, at);
      // Through the field's display, where it has one, the part's own format over its format.
      const own = spec.format && write && ((value: number) => write(value, locale));
      const shown = at === undefined ? undefined : text?.value(field, own);
      if (shown) return oneLine(shown(read));
      return read === null
        ? ""
        : typeof read === "number"
          ? write!(read, locale)
          : oneLine(String(read));
    };
  };
  const writers = content.map((part, i): PartWriter => {
    const write = writerOf(part, i);
    const { level } = part as { level?: number };
    if (level === undefined) return write;
    return (view, node, ...item) =>
      view.prefix.length + view.tree.depth[node]! === level ? write(view, node, ...item) : "";
  });
  return (...item) => writers.map((write, i) => ({ text: write(...item), style: styles[i] }));
}
