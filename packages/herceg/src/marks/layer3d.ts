// What 3D marks are made of: how each joins the chart's other 3D layers,
// and, for those drawing rows at places of their own (`point3d` and
// `line3d`), the fields of their axes and the groups of their series field.

import { heldCodes } from "../data/held-codes.ts";
import { positiveExtent, type Table } from "../data/table.ts";
import type { LegendEntry } from "../model/legend.ts";
import type { ChartConfig } from "../model/model.ts";
import type { Frozen, Line3DSpec, Point3DSpec } from "../spec/spec.ts";
import type { PaintReader, Theme } from "../theme.ts";
import {
  type ItemSources,
  type LayoutFrame,
  type LayoutMark,
  type LayoutResult,
  memberKeys,
} from "./layout-mark.ts";
import { type ColorRamp, type GlyphKey, type MarkIdentity, requireField } from "./mark.ts";
import {
  type AxisData,
  checkDepthOrder,
  type FaceFrame3D,
  type Frame3D,
  type Items3D,
  joinLayers3D,
  type Layer3D,
  type Placed3D,
  valueWriters,
} from "./plot3d.ts";
import { TableLayoutMark } from "./table-layout.ts";

export abstract class Layer3DMark<Spec extends MarkIdentity>
  extends TableLayoutMark<Spec>
  implements Layer3D
{
  readonly dimensions = 3;
  abstract readonly measure: string;

  constructor(input: Spec, table: Table) {
    checkDepthOrder(input, input.type);
    super(input, table);
  }

  join(
    marks: readonly LayoutMark[],
    config: ChartConfig,
    indices?: readonly number[],
    panel?: string,
  ): LayoutMark {
    return joinLayers3D(marks, config, indices, panel);
  }

  /** Charts draw 3D layers through `join`; drawn alone, a layer takes the default options. */
  draw(frame: LayoutFrame): LayoutResult {
    return joinLayers3D([this], { marks: [this] }).draw(frame);
  }

  abstract axisData(k: number, log: boolean): AxisData;
  abstract legend(
    id: string | number,
    color: (key: string) => string,
    theme: Theme,
    paint: PaintReader,
  ): LegendEntry[];
  abstract scales(
    theme: Theme,
    locale: string | undefined,
    paint: PaintReader,
  ): [ColorRamp[], GlyphKey[]];
  abstract items(frame: Frame3D): Items3D;
  abstract place(frame: FaceFrame3D): Placed3D;
}

/** Rows drawn as one in the legend: a category of `series`, or every row. */
export interface Group3D {
  label: string;
  category: string | undefined;
  /** The category's code; -1 without `series`. */
  code: number;
}

/** What the item at a row says of its place: each axis' value, as text and by field. */
export interface PlaceText {
  z: number;
  text: string[];
  values: Record<string, number | string>;
}

type RowsSpec3D = (Point3DSpec | Line3DSpec) & { readonly series?: string };

export abstract class RowsLayer3D<Spec extends RowsSpec3D> extends Layer3DMark<Spec> {
  readonly rowItems = true;
  readonly measure: string;
  readonly identity: ItemSources | undefined;
  protected readonly fields: readonly [string, string, string];
  #held: { version: number; groups: readonly Group3D[] } | undefined;

  constructor(input: Spec, table: Table, measure: string) {
    super(input, table);
    const { type, x, y, z, series, label }: Frozen<RowsSpec3D> = this.spec;
    this.fields = [x, y, z];
    for (const [k, axis] of ["x", "y", "z"].entries())
      requireField(table, this.fields[k]!, ["number", "time"], `${type} ${axis}`);
    if (series !== undefined) requireField(table, series, ["category"], `${type} series`);
    this.measure = label ?? measure;
    // Groups of a series field stand for its values, as series of it do.
    this.identity = series === undefined ? undefined : { field: series, ...memberKeys("series") };
  }

  axisData(k: number, log: boolean): AxisData {
    const field = this.fields[k]!;
    const kind = this.table.kind(field) === "time" ? "time" : "number";
    const extent = log ? positiveExtent(this.table.numbers(field)) : this.table.extent(field);
    return { field, kind, extent };
  }

  /** The columns of x, y, and z. */
  protected columns() {
    const { table, fields } = this;
    return [table.numbers(fields[0]), table.numbers(fields[1]), table.numbers(fields[2])] as const;
  }

  /** The series field's codes and categories, where there is one. */
  protected categories(): ReturnType<Table["categories"]> | undefined {
    const { series }: Frozen<RowsSpec3D> = this.spec;
    return series === undefined ? undefined : this.table.categories(series);
  }

  /** The categories of `series` rows hold, as legend groups (one group without `series`), once per table version. */
  protected groups(): readonly Group3D[] {
    const { table } = this;
    const series = this.categories();
    if (!series) return [{ label: this.measure, category: undefined, code: -1 }];
    if (this.#held?.version === table.version) return this.#held.groups;
    const { codes, dictionary } = series;
    const groups = heldCodes(codes, dictionary.length).map((code) => {
      const category = dictionary[code]!;
      return { label: category, category, code };
    });
    this.#held = { version: table.version, groups };
    return groups;
  }

  /** The table version and which groups a chart shows: what is found once for them is kept under it. */
  protected shownKey({ hidden, id }: Frame3D): string {
    const shows = this.groups().map((group) => !hidden.has(groupKey(id, group.category)));
    return `${this.table.version}|${shows.join()}`;
  }

  /**
   * The groups a chart shows, by code (the code 0 standing for every row
   * without `series`): each one's index, or -1. As long as the dictionary,
   * so only what `shownKey` does not find kept makes it.
   */
  protected shownGroups({ hidden, id }: Frame3D): Int32Array {
    const groupOf = new Int32Array(this.categories()?.dictionary.length ?? 1).fill(-1);
    this.groups().forEach((group, g) => {
      if (!hidden.has(groupKey(id, group.category))) groupOf[Math.max(0, group.code)] = g;
    });
    return groupOf;
  }

  /** What reads an item's place at a row, its values written as the chart's axes write them. */
  protected placeReader(frame: Frame3D): (row: number) => PlaceText {
    const { fields } = this;
    const columns = this.columns();
    const write = valueWriters(frame, this.table, fields);
    const names = frame.axes.map((axis) => axis.title || axis.name);
    return (row) => {
      const values: PlaceText["values"] = {};
      const text = fields.map((field, k) => {
        const value = columns[k]![row]!;
        values[field] = value;
        return `${names[k]} ${write[k]!(value)}`;
      });
      return { z: columns[2][row]!, text, values };
    };
  }
}

/** The legend and color key of a group of rows. */
export function groupKey(id: string | number, series: string | undefined): string {
  return JSON.stringify({ mark: id, series });
}
