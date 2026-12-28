// What treemaps, sunbursts, and trees share as marks: the tree of their
// table's rows (tree-data.ts), its nodes' paint (tree-paint.ts) and names
// (tree-labels.ts), and what every frame reads of them, whichever shapes
// it lays them out in.

import { pathOf } from "../data/hierarchy.ts";
import type { Table } from "../data/table.ts";
import type { ItemText } from "../fields/chart.ts";
import { formatNumber } from "../format/format.ts";
import { shareFormatter } from "../format/share.ts";
import type { CompiledFeatures } from "../model/features.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { LegendEntry } from "../model/legend.ts";
import type { InteractionConfig } from "../model/model.ts";
import { ChartError } from "../spec/errors.ts";
import type { Frozen, SunburstSpec, TreemapSpec, TreeSpec } from "../spec/spec.ts";
import type { TreeText } from "./features/tree-text.ts";
import {
  type ItemInfo,
  type ItemSources,
  type LayoutControls,
  type LayoutFrame,
  type LayoutItem,
  type LayoutMark,
  type LayoutResult,
  secondOf,
} from "./layout-mark.ts";
import { SUMMARY_BUDGET } from "./summary-budget.ts";
import { TableLayoutMark } from "./table-layout.ts";
import { allOf, count, drillControls, TreeData, type TreeView, where } from "./tree-data.ts";
import { TreeLabels } from "./tree-labels.ts";
import { checkTreeLevels, checkTreePaint, measureDomain, TreePaint } from "./tree-paint.ts";

/** A node's fill, undefined where it has none, and its opacity. */
export interface NodePaint {
  fill: string | undefined;
  opacity: number;
}

/** What the hierarchy's marks read alike of their specs. */
type AnyTree = SunburstSpec | TreemapSpec | TreeSpec;

export abstract class HierarchyMark<Spec extends AnyTree>
  extends TableLayoutMark<Spec>
  implements LayoutMark
{
  readonly publishes = true;
  readonly measure: string;
  readonly measureField: string | undefined;
  readonly identity: ItemSources;
  /** Clicks and Enter drill into nodes with `interaction.zoom`, and charts select their rows. */
  readonly interactions = ["zoom"] as const;
  readonly selects = true;
  readonly summaryBudget = SUMMARY_BUDGET;
  /** Labels of parts, in styles, or turned need the feature compiler, which hands them its code. */
  readonly featured: boolean;
  protected readonly data: TreeData;
  protected readonly labels: TreeLabels;
  readonly #paint: TreePaint;

  constructor(input: Spec, table: Table) {
    super(input, table);
    const spec: Frozen<AnyTree> = this.spec;
    const { type } = spec;
    this.data = new TreeData(table, spec, type);
    checkTreePaint(spec, type);
    checkTreeLevels(spec, type);
    this.#paint = new TreePaint(spec, this.data.draws);
    const { encoding } = this.data;
    this.labels = new TreeLabels(
      spec.labels,
      table,
      "path" in encoding ? encoding.path : undefined,
      "path" in encoding ? undefined : { node: encoding.id, parent: encoding.parent },
      type,
    );
    this.featured = this.labels.featured;
    this.#checkPartLevels();
    this.measure = spec.value ?? "Count";
    this.measureField = spec.value;
    // Items stand for their color field's values, as series of that field do.
    this.identity = { field: this.data.colorField, read: secondOf };
  }

  abstract draw(frame: LayoutFrame): LayoutResult;

  /** A refusal of the option at `path`. */
  protected fail(path: string, message: string): ChartError {
    return new ChartError({
      code: "invalid-option",
      path,
      message: `${this.spec.type} ${path}: ${message}`,
    });
  }

  /** `value`, the option at `path`, as a number of pixels, where given. */
  protected pixels(value: unknown, path: string): number | undefined {
    if (value !== undefined && !(typeof value === "number" && value >= 0 && value < Infinity))
      throw this.fail(
        path,
        `expected a number of pixels, at least 0; received ${JSON.stringify(value)}`,
      );
    return value as number | undefined;
  }

  /** Refuses parts of labels and tooltips for a `level` no node has. */
  #checkPartLevels(): void {
    const { labels, tooltip }: Frozen<AnyTree> = this.spec;
    const lists = {
      "labels.content": typeof labels === "object" ? labels.content : undefined,
      "tooltip.content": tooltip?.content,
      "tooltip.heading": tooltip?.heading,
    };
    for (const [list, parts] of Object.entries(lists))
      parts?.forEach((part, i) => {
        const level = typeof part === "object" ? part.level : undefined;
        if (level !== undefined && !(Number.isInteger(level) && level >= 0))
          throw this.fail(
            `${list}[${i}].level`,
            `expected a whole number from 0; received ${JSON.stringify(level)}`,
          );
      });
  }

  /** Each row's node and each node's counts, kept once a store selection changes. */
  selectionIndexes(): number {
    return this.data.selectionIndexes();
  }

  /** What the node keyed `key` groups by: each level's field at its name (see `TreeData.groupsOf`). */
  groupsOf(key: string): readonly ProvenanceGroup[] | undefined {
    return this.data.groupsOf(key);
  }

  /** Takes the feature compiler's code for its labels (see marks/features/tree-text.ts). */
  useTreeText(text: TreeText): void {
    this.labels.use(text);
  }

  legend(
    id: string | number,
    color: (key: string) => string,
    _theme?: unknown,
    _paint?: unknown,
    features?: Pick<CompiledFeatures, "fields">,
  ): LegendEntry[] {
    this.data.use(features);
    return this.data.legend(id, color);
  }

  hides(
    hidden: ReadonlySet<string>,
    id: string | number,
    features?: Pick<CompiledFeatures, "fields">,
  ): ((row: number) => boolean) | undefined {
    this.data.use(features);
    return this.data.hides(hidden, id);
  }

  controls(interaction: InteractionConfig | undefined): LayoutControls | undefined {
    return drillControls(interaction);
  }

  /** What a frame shows of the tree, before it is laid out. */
  protected read(frame: LayoutFrame) {
    const { data, table } = this;
    const spec: Frozen<AnyTree> = this.spec;
    const { id, hidden, locale } = frame;
    // Rows missing a path's value have a node of their own where the chart's displays keep them.
    data.use(frame.features);
    // A facet panel draws the part of the tree its rows give a value; a
    // chart drilled into a node, the subtree under it.
    const root = frame.root?.length ? data.rootOf(id, frame.root) : 0;
    const view = root > 0 ? data.drilled(root, frame.rows) : data.view(frame.rows);
    const { tree, group } = view;
    // Names, totals, and fields' labels as the chart's field displays write
    // them, where it has any; keys, parts, and rows read `view` itself.
    const fieldText = frame.features?.fields?.items(table);
    const written = fieldText?.tree(view, data.encoding) ?? view;
    const amount = fieldText?.amount(spec.value) ?? ((sum: number) => formatNumber(sum, locale));
    // Breadcrumbs take a strip above the tree in charts that drill.
    const crumbed = spec.breadcrumbs ?? (frame.drillable || root > 0);
    const crumbs = crumbed ? data.breadcrumbs(id, view, frame) : undefined;
    const top = crumbs?.height ?? 0;
    const bounds = { ...frame.bounds, y: frame.bounds.y + top, height: frame.bounds.height - top };
    // Hidden colors take no room.
    const shown = data.shown(id, view, hidden);
    const selected = frame.selected?.(table);
    const counts =
      selected &&
      data.selectedOf(
        view,
        selected,
        data.hiddenGroups(id, hidden),
        shown,
        frame.covered?.(table),
        frame.membership?.(table),
        frame.owner,
      );

    const colors: (string | undefined)[] = [];
    const colorOf = (node: number): string | undefined => {
      const g = group[node]!;
      if (g < 0) return undefined;
      colors[g] ??= frame.color(data.groupKey(id, data.groups()[g]!));
      return colors[g];
    };
    const context = this.#paint.context(this.#domain(frame, root), frame.paint, spec.type);

    const percent = shareFormatter(locale);
    const total = shown[0]!;
    const keyOf = (node: number) => data.keyOf(id, view, node);
    const rootKey = root > 0 ? keyOf(0) : undefined;
    const selectedText = (node: number) => data.selectedText(counts, node, locale, fieldText);
    // An item's names and path; its path as the fields' displays write it.
    const named = (node: number) => {
      const names = [...view.prefix, ...pathOf(tree, node)];
      const label = [...written.prefix, ...pathOf(written.tree, node)].join(" / ");
      return {
        key: keyOf(node),
        names,
        label: names.length ? label : allOf(frame.say),
        value: shown[node]!,
      };
    };
    return {
      /** The node of the whole tree drilled into; 0 for none. */
      root,
      rootKey,
      view,
      /** Its nodes' names, and those of the path to its root, as written. */
      written,
      /** Each node's total, hidden colors' left out. */
      shown,
      /** With a selection highlighted, what it holds of each node. */
      counts,
      crumbs,
      /** The room under the breadcrumbs. */
      bounds,
      keyOf,
      /** A node's paint: its color group's color, the measured opacity or `fallback`, its look. */
      paintOf: (node: number, fallback: number): NodePaint =>
        this.#paint.of(tree, view.values, shown, node, colorOf(node), fallback, context),
      /** The item of a node painted `fill` at `opacity`, but for its place. */
      itemOf: (
        node: number,
        fill: string | undefined,
        opacity: number,
      ): Omit<LayoutItem, "px" | "py" | "outline"> => ({
        ...named(node),
        color: fill ?? colorOf(node) ?? frame.theme.muted,
        // A drilled view's root is the whole of what is shown: no share, nor one of zero.
        text: `${amount(shown[node]!)}${node > 0 && total > 0 ? ` (${percent(shown[node]! / total)}${where(written)})` : ""}${selectedText(node)}`,
        coverage: data.coverageOf(counts, node),
        ...((fill === undefined || !opacity) && { unpainted: true as const }),
      }),
      /** What `getItems` says of a drawn node, but for its place; a drilled root's parent is the whole tree's. */
      infoOf: (node: number): Omit<ItemInfo, "box"> => {
        const parent = tree.parent[node]!;
        return {
          ...named(node),
          depth: tree.depth[node]!,
          parent: node === 0 ? data.parentKey(id, view) : parent > 0 ? keyOf(parent) : rootKey,
        };
      },
      /** What the label of a node says, its parts in their styles (see `TreeLabels.parts`). */
      write: (node: number) =>
        this.labels.parts(
          view,
          node,
          shown[node]!,
          (field) => data.soleRowOf(view, node, field),
          locale,
          fieldText,
          fieldText?.amount(spec.value),
          written.tree.names,
        ),
      /** What the layout says of its rows and in words. */
      result: {
        summary: () => this.#summary(written, shown, percent, amount, fieldText),
        omissions: () => data.omissions(id, hidden, frame.rows, view.keep, root > 0),
        rowsOf: (key, of, hold) => (of === table ? data.rowsOf(id, view, key, hold) : undefined),
        soleRow: (key, of, field) =>
          of === table ? data.soleRow(id, view, key, field) : undefined,
      } satisfies Partial<LayoutResult>,
    };
  }

  /** What measures read across the tree (see `measureDomain`): the drilled tree's, alike in every facet panel. */
  #domain(frame: LayoutFrame, root: number) {
    if (!this.#paint.measured) return { value: 0, depth: 0 };
    const view = root > 0 ? this.data.drilled(root) : this.data.view();
    const shown = this.data.shown(frame.id, view, frame.hidden);
    const levels = this.spec.levels ?? Number.POSITIVE_INFINITY;
    return measureDomain(view, shown, levels, this.data.draws);
  }

  #summary(
    view: TreeView,
    shown: Float64Array,
    percent: (value: number) => string,
    amount: (value: number) => string,
    text: ItemText | undefined,
  ): string {
    const { tree } = view;
    const { type, path, node, value } = this.spec;
    const label = (field: string) => text?.label(field) ?? field;
    const fields = path?.map(label).join(" / ") ?? label(node!);
    const what = `${type[0]!.toUpperCase()}${type.slice(1)} of ${value ? `${label(value)} by ${fields}` : fields}${where(view)}`;
    const total = shown[0]!;
    if (!this.data.draws(total)) return `${what}, with nothing to show.`;
    // The branches drawn: shown, and with rows (in a facet panel, its own).
    const visible = this.data.largest(view.tops, shown);
    const largest = visible
      .slice(0, 3)
      .filter(({ node }) => shown[node]! > 0)
      .map(({ node }) => `${tree.names[node]} ${percent(shown[node]! / total)}`);
    const totals = `${what}: ${count(this.data.leaves(tree, shown), "leaf", "leaves")} in ${count(visible.length, "group", "groups")} totaling ${amount(total)}.`;
    // None where every row ends at a tree's root, or is a zero.
    return largest.length ? `${totals} Largest: ${largest.join(", ")}.` : totals;
  }
}

/** Shapes of a tree drawn alike: at one depth, in one look, dimmed or not. */
export interface TreeBatch {
  /** What it is of, which its geometry's key begins with. */
  readonly name: string;
  readonly dim: boolean;
  /** Its place among the others, compared number by number. */
  readonly order: readonly number[];
}

/** `batches` in the order they draw, each with its geometry's key: those of one name in looks of their own are numbered. */
export function keyedBatches<B extends TreeBatch>(batches: Iterable<B>): [key: string, batch: B][] {
  const ordered = [...batches].sort((a, b) => {
    for (let i = 0; i < a.order.length; i++)
      if (a.order[i] !== b.order[i]) return a.order[i]! - b.order[i]!;
    return 0;
  });
  const named = new Map<string, number>();
  const keyed: [key: string, batch: B][] = [];
  for (const batch of ordered) {
    const look = batch.dim ? "-dimmed" : "";
    const n = named.get(batch.name + look) ?? 0;
    named.set(batch.name + look, n + 1);
    keyed.push([`${batch.name}${n > 0 ? `-${n}` : ""}${look}`, batch]);
  }
  return keyed;
}
