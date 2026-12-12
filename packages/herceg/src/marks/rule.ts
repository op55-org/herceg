import type { CategoryField, PositionField, Schema, Table } from "../data/table.ts";
import { labelHalo } from "../draw/label-halo.ts";
import { ruleDrawing } from "../draw/rule.ts";
import { type Formatter, lazyFormat } from "../format/format.ts";
import type { Baseline } from "../layout/baseline.ts";
import { anchorBlock, type BlockAnchor } from "../layout/block.ts";
import {
  type LabelledMark,
  type LabelPlacement,
  type LabelRequest,
  type Moves,
  mirrorPlaces,
  placePanel,
} from "../layout/placer.ts";
import { lineCount, type MeasureText, textLines } from "../layout/text.ts";
import type { CompiledFeatures } from "../model/features.ts";
import type { MarkAxis } from "../options/mark-axis.ts";
import { RULE_NAMES } from "../options/names.ts";
import { made, refuseUnknown } from "../options/refuse.ts";
import type { Geometry, Rect, RuleGeometry } from "../scene/scene.ts";
import type { LabelLayoutSpec, RuleLabelSpec, TrackLabelPlaceSpec } from "../spec/encoding.ts";
import type { Coordinate } from "../spec/place.ts";
import type {
  AnnotationPosition,
  Clip,
  Dash,
  Frozen,
  RulePosition,
  RuleSpec,
} from "../spec/spec.ts";
import type { LabelStyle } from "../spec/style.ts";
import { dashPattern } from "../style/dash.ts";
import { cssFont, type TextPaint } from "../style/style.ts";
import type { Theme } from "../theme.ts";
import {
  AnnotationData,
  type AtThresholds,
  categoryText,
  checkLegend,
  type ItemPlace,
  type Items,
  inView,
  itemsIn,
  type Label,
  labelOf,
  leadersGeometry,
  type PlaceOption,
  position,
  readsTable,
  type TextField,
  thresholdPlace,
  valueAt,
} from "./annotation.ts";
import type { DrawnMark, PartBuilders } from "./drawn.ts";
import type { ItemKeyed, LabelPartOf } from "./encoding.ts";
import type { PartText } from "./features/part-text.ts";
import {
  grown,
  labelBox,
  labelPaint,
  labelsGeometry,
  movedLabel,
  type PlacedLabel,
  paintedReach,
} from "./labels.ts";
import { definedFields } from "./line.ts";
import type {
  AxisFormat,
  ChartMark,
  Frame,
  MARK,
  Mark,
  MarkKey,
  RowParts,
  TableMark,
} from "./mark.ts";
import { checkOptionalItemKey, frozen, painted } from "./mark.ts";
import { scaleOfAxis } from "./value-axis.ts";

/**
 * A rule's label: its text, or each row's `field`; where it goes (`Place`:
 * a track's, outside the plot taking a `room`) and how it looks.
 */
export type RuleLabel<
  F extends string = string,
  Layout = LabelLayoutSpec,
  Place = TrackLabelPlaceSpec,
> =
  | string
  | ((
      | { text: string; field?: never; content?: never }
      | { field: F; text?: never; content?: never }
      | { content: readonly LabelPartOf<F>[]; text?: never; field?: never; format?: never }
    ) &
      Layout & {
        format?: RuleLabelSpec["format"];
        style?: LabelStyle;
        place?: Place;
      });

/** A rule's look and options; places on items in `span` name category fields `C` of its table. */
interface RuleStyle<C extends string = never> {
  /**
   * The y axis the values are on: "left" (default), "right" (the chart's
   * `yRight`), or the name of one of the chart's `yAxes`.
   */
  axis?: MarkAxis;
  /** With the chart's `facet`, draw all rows in every panel instead of splitting them. */
  facet?: "repeat";
  /**
   * What the rules are cut to: "plot", "chart", or false for nothing.
   * Without it, rules are drawn whole, and left out while their place in
   * data (a value, field, or category) is out of the plot's view; rules at
   * pixels or a share of a frame are drawn wherever they are.
   */
  clip?: Clip;
  /** With the chart's `panels`, the id of the panel to draw in, or "*" for every panel. */
  panel?: string;
  stroke?: string;
  strokeWidth?: number;
  /** Pixel dash array, or a matplotlib style scaled by strokeWidth (default 1). */
  dash?: Dash;
  /** From 0 to 1. */
  strokeOpacity?: number;
  /** Where along the other axis the rule runs; the plot's whole extent by default. */
  span?: readonly [Coordinate | ItemPlace<C>, Coordinate | ItemPlace<C>];
  /** Whether the rule's value counts toward its axis' domain; false by default. */
  contributeDomain?: boolean;
  /** `true` lists the rules in the chart's legends by their label; they are left out by default. */
  legend?: boolean;
  /** Where the rules are drawn among the panel's marks: higher above lower; 0 by default. */
  zIndex?: number;
  /** `false`: the pointer passes through the marks: clicks, hover, and context menus pick what is under them. */
  pick?: boolean;
  /** `false`: tooltips, hover, and the keyboard leave the marks out. */
  inspect?: boolean;
  id?: string;
}

/**
 * A rule at a constant place, `y` for a horizontal rule and `x` for a
 * vertical one; or one at each step of a field's thresholds
 * (`{ thresholds: "p99" }`), in the step's color unless `stroke` is given.
 */
export type RuleOptions = RuleStyle &
  RulePosition<PlaceOption<never> | AtThresholds> & {
    /** Text drawn by the rule: its text, or a label object (place, style). */
    label?: RuleLabel<never>;
    /**
     * Dragging the rule moves it along its axis: `itemMove` events report
     * its value while it moves (`preview`), where it is dropped
     * (`commit`), and Escape or a lost pointer (`cancel`). The value is the
     * application's to set in these options; until it does, the rule goes
     * back. Rules at a number or a date only.
     */
    drag?: boolean;
  };

/** Rules from a table, one per row; places may also be constants. */
export type RuleDataOptions<S extends Schema> = RuleStyle<CategoryField<S>> &
  ItemKeyed<S> &
  RulePosition<PlaceOption<PositionField<S>, CategoryField<S>>> & {
    /** Text drawn by every rule: constant, or each row's `field`. */
    label?: RuleLabel<TextField<S>>;
  };

/** Why a rule spec has no single position, if it has neither or both of x and y. */
export function ruleFormError(spec: { x?: unknown; y?: unknown }): string | undefined {
  return (spec.x === undefined) === (spec.y === undefined)
    ? "rule: needs exactly one of x and y"
    : undefined;
}

/** Pixels between a rule and its label, and between an outside label and the axis' labels. */
const LABEL_GAP = 4;

/** Why a vertical rule's label takes no `room`. */
export const VERTICAL_ROOM =
  "a vertical rule's labels stand above or below the plot, where no track is kept; drop room";

/**
 * Reference lines, horizontal at `y` or vertical at `x`, across the plot or
 * along `span`. Their values count toward the axis domain when they say so
 * (`contributeDomain`), so thresholds meant to show stay in view.
 */
export class RuleMark implements Mark<Frozen<RuleSpec>>, LabelledMark {
  declare readonly [MARK]: true;
  readonly spec: Frozen<RuleSpec>;
  readonly tooltip = "x";
  readonly featured: boolean;
  readonly domainFallback: boolean;
  readonly thresholds: AtThresholds | undefined;
  readonly #data: AnnotationData;
  /** Its places as its data reads them: at thresholds, the steps' column. */
  readonly #positions: {
    readonly x?: Frozen<AnnotationPosition> | undefined;
    readonly y?: Frozen<AnnotationPosition> | undefined;
    readonly span: readonly (Frozen<AnnotationPosition> | undefined)[];
  };
  /** Its items in a chart of compiled features (see `itemsIn`). */
  readonly #items: (features: CompiledFeatures | undefined) => Items;
  /** The row of each label its labels geometry drew (see `partOf`). */
  readonly #labelRows = new WeakMap<Geometry, Uint32Array>();
  /** At thresholds, the step of each rule or label a geometry drew (see `partOf`). */
  readonly #stepKeys = new WeakMap<Geometry, readonly string[]>();
  /** The label drawn as rules always draw theirs: plain text, in the default place, kept apart from none. */
  readonly #plain: boolean;
  /**
   * The rules whose labels go apart, and those labels once asked for, kept
   * from drawing the rules to drawing their labels in one panel and frame,
   * so the panel's placer reads its rows once (see `labelRequests`).
   */
  #kept:
    | {
        frame: Frame;
        key: MarkKey;
        rows: RowParts | undefined;
        rules: RuleGeometry[];
        apart: ApartRule[];
        labels?: ApartLabel[];
      }
    | undefined;
  readonly placer = placePanel;
  readonly labelLayout: Mark["labelLayout"];
  /** Where a chart's drag holds the rule (`drag`), by the chart's model: drawn there in place of its value until dropped. */
  readonly moved = new WeakMap<object, number>();

  constructor(input: RuleSpec, table?: Table) {
    checkLegend(input, "rule");
    const [held, stepped] = thresholdPlace(input, "rule");
    this.spec = frozen(held);
    this.thresholds = stepped;
    // Read from the copy: the caller may change what it passed.
    const spec = this.spec;
    this.domainFallback = spec.contributeDomain !== true;
    const problem = ruleFormError(spec);
    if (problem) throw new Error(problem);
    const label = labelOf(spec.label);
    const [from, to] = spec.span ?? [];
    if (stepped && readsTable([from, to], spec.label))
      throw new Error(
        `rule ${spec.x === undefined ? "y" : "x"}.thresholds: rules at thresholds stand for steps, not rows; give span and label no fields`,
      );
    // At thresholds, the place is the steps' values (see `stepItems`).
    const step = (place: unknown) => (place === undefined || !stepped ? place : "at");
    const positions = {
      x: step(spec.x) as Frozen<AnnotationPosition> | undefined,
      y: step(spec.y) as Frozen<AnnotationPosition> | undefined,
      span: [from, to],
    };
    this.#positions = positions;
    const data = (columns?: Record<string, Float64Array>) =>
      new AnnotationData(
        table,
        { x: positions.x, y: positions.y, "span[0]": from, "span[1]": to },
        label,
        "rule",
        { x: "x", y: scaleOfAxis(spec.axis) },
        spec.x !== undefined ? "y" : "x",
        undefined,
        columns,
      );
    // Without the chart's steps, it has none.
    this.#data = data(stepped && { at: new Float64Array(0) });
    this.labelLayout = this.#data.label ? this.#data.layout : undefined;
    this.#items = itemsIn(this, this.#data, !!stepped, false, data);
    // Rows a constant annotation does not read have no items to name.
    checkOptionalItemKey(this.#data.table, this.spec.itemKey, "rule");
    if (spec.drag) {
      // A rule of a row moves with it; a drag moves a value the application keeps.
      if (table)
        throw new Error(
          "rule drag: rules over a table move with their rows; drag a rule of a value",
        );
      const at = spec.x ?? spec.y;
      if (typeof at !== "number" && !(at instanceof Date))
        throw new Error(
          `rule drag: a dragged rule stands at a number or a date along its axis; give ${spec.x === undefined ? "y" : "x"} one`,
        );
    }
    const { layout } = this.#data;
    this.#plain =
      typeof spec.label === "string" ||
      (label !== undefined &&
        !label.style &&
        !label.place &&
        !label.format &&
        layout.overlap === "show" &&
        layout.group === undefined);
    const vertical = spec.x !== undefined;
    const place = label?.place;
    // A room the feature compiler checks, and fits labels to; labels it places by their baseline.
    this.featured =
      lazyFormat(label?.format) ||
      label?.content !== undefined ||
      !!stepped ||
      place?.room !== undefined ||
      label?.style?.verticalAlign === "baseline";
    if (vertical && place?.room !== undefined)
      throw new Error(`rule label.place.room: ${VERTICAL_ROOM}`);
    if (place?.outside && place.attachment === "center")
      throw new Error(
        `rule label.place: a label outside the plot goes at the rule's start or end; give attachment "start" or "end"`,
      );
    if (vertical && place?.outside && place.reserve)
      throw new Error(
        "rule label.place.reserve: room is kept beside the plots, for horizontal rules' labels; drop reserve",
      );
    if (spec.strokeOpacity !== undefined && !(spec.strokeOpacity >= 0 && spec.strokeOpacity <= 1))
      throw new RangeError(
        `rule strokeOpacity: expected a number from 0 to 1; received ${spec.strokeOpacity}`,
      );
  }

  get table(): Table | undefined {
    return this.#data.table;
  }

  channelKind(axis: "x" | "y") {
    const own = this.#positions[axis];
    // Along the other axis, a span of fields says what that axis holds.
    if (own !== undefined) return this.#data.kind(own);
    const [from, to] = this.#positions.span;
    return this.#data.kind(from) ?? this.#data.kind(to);
  }

  series() {
    return [];
  }

  labelEntries(
    key: MarkKey,
    locale: string | undefined,
    rows?: RowParts,
    pattern?: (format: object, locale: string | undefined, path: string) => Formatter,
  ) {
    const data = this.#data;
    return data.entries(key, locale, rows, data.writer(locale, pattern));
  }

  describe(
    format: AxisFormat,
    locale: string | undefined,
    rows?: RowParts,
    frames?: readonly Frame[],
    features?: CompiledFeatures,
  ): string | undefined {
    const vertical = this.spec.x !== undefined;
    const data = this.#items(frames?.[0]?.features ?? features).data;
    const place = data.place(this.#along(vertical ? "x" : "y")[0]!);
    const f = vertical ? format.x : format.y;
    return data.summary(
      ["Rule", "Rules"],
      locale,
      (i) => {
        if (place.kind === "category") {
          const category = data.category(place, i);
          const axis = vertical ? "x" : "y";
          return category === undefined
            ? undefined
            : `${axis} ${categoryText(format, axis, category)}`;
        }
        if (place.kind !== "value")
          return place.kind === "frame" || place.kind === "item"
            ? vertical
              ? "x"
              : "y"
            : undefined;
        const value = valueAt(place.channel, i);
        return Number.isFinite(value) ? `${vertical ? "x" : "y"} ${f(value)}` : undefined;
      },
      rows,
      frames,
      format.content,
      (i) => data.value(place, i),
    );
  }

  /** A rule's place on its axis, and its span's on the other. */
  #along(axis: "x" | "y"): readonly (Frozen<AnnotationPosition> | undefined)[] {
    const own = this.#positions[axis];
    return own !== undefined ? [own] : this.#positions.span;
  }

  xExtent(
    _series: unknown,
    log: boolean,
    _breaks?: unknown,
    rows?: RowParts,
    features?: CompiledFeatures,
  ) {
    return this.#items(features).data.extent(this.#along("x"), log, undefined, rows);
  }

  get scaled() {
    return this.#data.scaled;
  }

  get follows() {
    return this.#data.follows;
  }

  scaleExtent(
    name: string,
    axis: "x" | "y",
    log: boolean,
    rows?: RowParts,
    features?: CompiledFeatures,
  ) {
    return this.#items(features).data.extent(this.#along(axis), log, undefined, rows, name);
  }

  yExtent(
    _series: unknown,
    _x0: number,
    _x1: number,
    log: boolean,
    _breaks?: unknown,
    rows?: RowParts,
    features?: CompiledFeatures,
  ) {
    return this.#items(features).data.extent(this.#along("y"), log, undefined, rows);
  }

  /**
   * The labels' paint: muted text, the label's style over it, its colors
   * read as `frame` reads them (layout reads only its size and font).
   */
  #paint(frame: Pick<Frame, "theme"> & Partial<Pick<Frame, "read">>) {
    const style = this.#data.label?.style;
    return labelPaint(
      frame.theme,
      frame.theme.muted,
      style && frame.read ? frame.read(style, "rule label.style") : style,
    );
  }

  /**
   * Room the rules' labels outside the plot keep beside it, in pixels: the
   * widest label at each side's end of horizontal rules; with a `room`,
   * that (halos and boxes too) within its bounds, or a fixed one from the
   * options alone. Their offset comes on top.
   */
  room(
    measure: MeasureText,
    theme: Theme,
    locale: string | undefined,
    features: CompiledFeatures | undefined,
  ): [number, number] {
    const label = this.#data.label;
    const place = label?.place;
    if (!label || this.spec.y === undefined || !place?.outside || place.reserve === false)
      return [0, 0];
    const offset = place.offset ?? 0;
    let room = typeof place.room === "number" ? place.room + offset : undefined;
    if (room === undefined) {
      // As the labels are drawn: written by their format, in their boxes, moved by their offset.
      const paint = this.#paint({ theme });
      const write = this.#data.writer(locale, features?.of(this)?.format);
      const content = features?.of(this)?.content;
      const data = this.#items(features).data;
      const at = data.place(this.#positions.y!);
      let widest = 0;
      data.each(undefined, (i) => {
        const value = data.value(at, i);
        const parts = content?.styled?.(i, "", value, undefined, paint, { measure });
        const text = data.text(i, locale, write, content, value);
        widest = Math.max(widest, parts ? parts.lines.width : measure(text, paint.css));
      });
      const [, right, , left] = paint.background ? paint.padding : [0, 0, 0, 0];
      const bounds = features?.of(this)?.labelRoom?.bounds;
      room = bounds
        ? Math.min(
            Math.max(Math.ceil(widest + left + right + this.#reach(paint, { theme })), bounds.min),
            bounds.max,
          ) + offset
        : Math.ceil(widest + left + right + offset);
    }
    return (place.attachment ?? "end") === "end" ? [0, room] : [room, 0];
  }

  /** How far its labels' painting reaches past their blocks: a halo, or a box's outline. */
  #reach(paint: TextPaint, frame: Pick<Frame, "theme"> & Partial<Pick<Frame, "paint">>): number {
    const halo = this.#data.label?.style?.halo ?? false;
    return paintedReach(paint, labelHalo(halo, { paint: (color) => color, ...frame }));
  }

  /**
   * Its rules and their labels are rows (of its table, or of its places
   * given alone): a rule's, in its key; labels apart, as drawn. At
   * thresholds, they are its steps, by key.
   */
  partOf(drawn: DrawnMark, geometry: Geometry, index: number, parts: PartBuilders) {
    const steps = this.#stepKeys.get(geometry);
    if (steps) return index < steps.length ? parts.group(drawn, [], [steps[index]!]) : undefined;
    if (geometry.kind === "rule")
      return index === 0
        ? parts.annotation(
            drawn,
            this.table,
            Number(geometry.key.slice(geometry.key.lastIndexOf(":") + 1)),
          )
        : undefined;
    const rows = this.#labelRows.get(geometry);
    return rows && index < rows.length
      ? parts.annotation(drawn, this.table, rows[index]!)
      : undefined;
  }

  /** Its rules, plain labels drawn on them; the panel's placer places the others (`labelRequests`). */
  geometry(_series: unknown, frame: Frame, key: MarkKey, panelRows?: RowParts): Geometry[] {
    const { rules, apart } = this.#rules(frame, key, panelRows);
    // The panel's placer asks for their labels next.
    this.#kept = this.#data.label ? { frame, key, rows: panelRows, rules, apart } : undefined;
    return rules;
  }

  /**
   * Its labels placed apart from their rules, for a panel's placer (see
   * `LabelledMark`); then, where another label of the panel naming no
   * group gives way, those drawn on their rules, which stay there.
   */
  labelRequests(frame: Frame, key: MarkKey, panelRows?: RowParts): readonly LabelRequest[] {
    if (!this.#data.label) return [];
    const kept = this.#keptIn(frame, key, panelRows);
    kept.labels ??= this.#labels(frame, key, kept.apart);
    const requests = kept.labels.map((l) => l.request);
    if (this.#plain && frame.placedGroups?.has(undefined))
      for (const rule of kept.rules) {
        const box = ruleDrawing.labelBox(rule, frame.theme.fontSize);
        if (box)
          requests.push({
            mark: key,
            index: requests.length,
            group: undefined,
            overlap: "show",
            priority: 0,
            anchor: box,
            block: box,
            places: [],
            leader: false,
            bounds: null,
          });
      }
    // Asked for none, it is not asked to draw: let the frame go.
    if (requests.length === 0) this.#kept = undefined;
    return requests;
  }

  /** Its labels at their placements, in request order. */
  drawLabels(
    frame: Frame,
    key: MarkKey,
    panelRows: RowParts | undefined,
    placements: readonly LabelPlacement[],
  ): Geometry[] {
    const kept = this.#keptIn(frame, key, panelRows);
    this.#kept = undefined;
    const labels = kept.labels ?? this.#labels(frame, key, kept.apart);
    return this.#drawLabels(frame, key, labels, placements);
  }

  /** The rules in `frame`'s panel, and those whose labels go apart: as just drawn there, or afresh. */
  #keptIn(frame: Frame, key: MarkKey, rows: RowParts | undefined) {
    const kept = this.#kept;
    if (kept?.frame === frame && kept.key === key && kept.rows === rows) return kept;
    this.#kept = { frame, key, rows, ...this.#rules(frame, key, rows) };
    return this.#kept;
  }

  /**
   * Its rules in view, of the rows the legend leaves shown, and those whose
   * labels are placed apart from them (styled, or of several lines), each
   * with its row, its label's text, and the box the label stays in (the
   * plot, or the chart for a rule outside the plot).
   */
  #rules(
    frame: Frame,
    key: MarkKey,
    panelRows: RowParts | undefined,
  ): { rules: RuleGeometry[]; apart: ApartRule[] } {
    const { data, keys, colors } = this.#items(frame.features);
    const rows = data.shown(frame.hidden, key, panelRows);
    const { spec } = this;
    const { plot } = frame;
    const vertical = spec.x !== undefined;
    const scale = vertical ? frame.x : frame.y;
    // Dragged, it is drawn where the drag holds it.
    const place = data.place(this.moved.get(frame.owner) ?? this.#along(vertical ? "x" : "y")[0]!);
    const across = vertical ? frame.y : frame.x;
    const span = spec.span?.map((c) => data.place(c));
    const strokeWidth = spec.strokeWidth ?? 1;
    const dash = dashPattern(spec.dash, strokeWidth) ?? [4, 4];
    const label = data.label;
    const write = data.writer(frame.locale, frame.features?.of(this)?.format);
    const content = frame.features?.of(this)?.content;
    const rules: RuleGeometry[] = [];
    const apart: ApartRule[] = [];
    const paint = this.#paint(frame);
    // Labels placed by verticalAlign, and labels of styled parts, are placed as blocks.
    const styled = content?.styled;
    const blocks = this.#plain && (paint.verticalAlign !== undefined || !!styled);
    const plain = (text: string | undefined) => this.#plain && !blocks && !text?.includes("\n");
    const [lo, hi] = vertical ? [plot.y, plot.y + plot.height] : [plot.x, plot.x + plot.width];
    const [start, end] = vertical ? [plot.x, plot.x + plot.width] : [plot.y, plot.y + plot.height];
    const axis = vertical ? "x" : "y";
    const offset = place.coordinate.offset ?? 0;
    data.each(rows, (i) => {
      const at = data.pixel(place, axis, i, scale, frame);
      // Without a clip of its own, a rule shows while its place in data is in view.
      if (at === undefined || (spec.clip === undefined && !inView(place, at - offset, axis, plot)))
        return;
      let a = lo;
      let b = hi;
      if (span) {
        const p = data.pixel(span[0]!, vertical ? "y" : "x", i, across, frame);
        const q = data.pixel(span[1]!, vertical ? "y" : "x", i, across, frame);
        if (p === undefined || q === undefined) return;
        [a, b] = [Math.min(p, q), Math.max(p, q)];
      }
      const text = label
        ? data.text(i, frame.locale, write, content, data.value(place, i))
        : undefined;
      // At thresholds, keyed by its step and in its color.
      const rule: RuleGeometry = {
        kind: "rule",
        draw: ruleDrawing,
        key: `${JSON.stringify(key)}:${keys?.[i] ?? i}`,
        stroke:
          painted(frame.paint, spec.stroke, "rule stroke") ??
          (colors ? frame.paint(colors[i]!, "chart fields") : frame.theme.muted),
        strokeWidth,
        dash,
        x1: vertical ? at : a,
        x2: vertical ? at : b,
        y1: vertical ? a : at,
        y2: vertical ? b : at,
        // Labels of several lines are placed as a block, as styled ones are,
        // and those of a horizontal rule along no length, whose ends tell
        // no direction (x1 === x2 too).
        label: plain(text) && (vertical || a !== b) ? text : undefined,
      };
      if (spec.strokeOpacity !== undefined) rule.opacity = spec.strokeOpacity;
      // Labels stay in the plot, or in the chart for a rule outside the plot.
      const bounds = at >= start - 0.5 && at <= end + 0.5 ? plot : (frame.chart ?? plot);
      if (rule.label)
        rule.labelIn = {
          width: frame.measure(rule.label, cssFont(frame.theme.font, frame.theme.fontSize)),
          plot: bounds,
        };
      rules.push(rule);
      if (keys) this.#stepKeys.set(rule, [keys[i]!]);
      // A label that writes nothing takes no place, so it hides no other.
      if (text && /[^\n]/.test(text) && !rule.label)
        apart.push({
          row: i,
          rule,
          bounds,
          text,
          parts: styled?.(i, "", data.value(place, i), undefined, paint, frame),
        });
    });
    return { rules, apart };
  }

  /**
   * The labels of `drawn` placed apart from their rules: each at its place
   * by the rule, and its request, which may move it to its mirror image
   * across the rule, then inside its bounds; a label outside the plot goes
   * beside the axis' labels, and stays there.
   */
  #labels(frame: Frame, key: MarkKey, drawn: readonly ApartRule[]): ApartLabel[] {
    const paint = this.#paint(frame);
    // Labels keep apart as painted: outlines and halos too.
    const reach = this.#reach(paint, frame);
    const place = this.#data.label?.place;
    const outside = place?.outside;
    const { group, overlap, priority, leader } = this.#data.layout;
    // Outside, labels wider than their room's most are shortened to it, their boxes and halos in it.
    const room = frame.features?.of(this)?.labelRoom;
    const [, right, , left] = paint.background ? paint.padding : [0, 0, 0, 0];
    const fits = (room?.bounds.max ?? Number.POSITIVE_INFINITY) - left - right - reach;
    const vertical = this.spec.x !== undefined;
    // Placed by their baseline as the feature compiler places them, the font read once.
    const baseline = frame.features?.of(this)?.baseline?.(paint, frame);
    const out: ApartLabel[] = [];
    for (const apart of drawn) {
      const { row, rule, bounds } = apart;
      const fitted: [string, PartText | undefined] | undefined =
        room && fits < Number.POSITIVE_INFINITY
          ? room.fit(apart.text, apart.parts, fits, paint.css, frame.measure)
          : [apart.text, apart.parts];
      if (!fitted) continue;
      const [text, parts] = fitted;
      const at = this.#place(text, rule, frame, paint, parts, baseline);
      // Measured either way, so a placer sees what each label covers; one
      // outside the plot keeps its one place, beside the axis' labels.
      const box = grown(labelBox(at, paint, frame.measure), reach);
      const places = outside
        ? [{ dx: 0, dy: 0 }]
        : mirrorPlaces(box, vertical ? { axis: "x", at: rule.x1 } : { axis: "y", at: rule.y1 });
      const attachment = place?.attachment ?? (vertical ? "start" : "end");
      // The point it labels, where its rule ends (or its middle), which leaders go back to.
      const point = vertical
        ? {
            x: rule.x1,
            y:
              attachment === "start"
                ? rule.y1
                : attachment === "end"
                  ? rule.y2
                  : (rule.y1 + rule.y2) / 2,
            size: 0,
          }
        : {
            x:
              attachment === "start"
                ? rule.x1
                : attachment === "end"
                  ? rule.x2
                  : (rule.x1 + rule.x2) / 2,
            y: rule.y1,
            size: 0,
          };
      const request: LabelRequest = {
        mark: key,
        index: out.length,
        group,
        overlap,
        priority,
        anchor: { x: box.x, y: box.y },
        block: { width: box.width, height: box.height },
        places,
        moves:
          overlap === "move" ? slides(box, places, vertical, attachment, !!outside) : undefined,
        point,
        leader,
        bounds: outside ? null : bounds,
      };
      out.push({ row, at, request, stroke: rule.stroke });
    }
    return out;
  }

  /** The geometry of `labels` at their placements; none left out. */
  #drawLabels(
    frame: Frame,
    key: MarkKey,
    labels: readonly ApartLabel[],
    placements: readonly LabelPlacement[],
  ): Geometry[] {
    const placed: PlacedLabel[] = [];
    // The row of each label drawn, for drawn-mark records.
    const rows: number[] = [];
    // Leaders, and the stroke of each one's rule.
    const leaders: number[] = [];
    const strokes: string[] = [];
    labels.forEach(({ row, at, stroke }, k) => {
      const placement = placements[k];
      if (placement === null || placement === undefined) return;
      placed.push(movedLabel(at, [placement.dx, placement.dy]));
      rows.push(row);
      if (placement.leader) {
        leaders.push(...placement.leader);
        strokes.push(stroke);
      }
    });
    if (placed.length === 0) return [];
    const id = JSON.stringify(key);
    const owners: number[] = [];
    const geometry = labelsGeometry(
      `${id}|labels`,
      placed,
      this.#paint(frame),
      this.#data.label?.style?.halo ?? false,
      frame,
      owners,
    );
    this.#labelRows.set(
      geometry,
      Uint32Array.from(owners, (k) => rows[k]!),
    );
    const steps = this.#items(frame.features).keys;
    if (steps)
      this.#stepKeys.set(
        geometry,
        owners.map((k) => steps[rows[k]!]!),
      );
    if (leaders.length === 0) return [geometry];
    const { look } = this.#data.layout;
    return [
      ...leadersGeometry(`${id}|leaders`, leaders, strokes, look, frame, "rule label.leader"),
      geometry,
    ];
  }

  /**
   * Where a rule's label goes: at the rule's start, middle, or end (left to
   * right, top to bottom), above a horizontal rule and beside a vertical
   * one; outside, beyond the axis' labels at that end of the plot. Its
   * point is its first line's: a label of several lines grows away from
   * the rule or plot it is beside, and is centered where it is centered.
   * A style's verticalAlign puts the block's top, middle, or bottom, box
   * and all, at the place instead: a horizontal rule's label below it, on
   * it, or above it; "baseline" puts its first line's baseline where the
   * label's natural edge would be (above a horizontal rule, beside it
   * outside the plot), as `baseline` places it. A label of `parts` is
   * placed as a block too.
   */
  #place(
    text: string,
    rule: RuleGeometry,
    frame: Frame,
    paint: TextPaint,
    parts: PartText | undefined,
    baseline: Baseline | undefined,
  ): PlacedLabel {
    const place: Frozen<TrackLabelPlaceSpec> = this.#data.label?.place ?? {};
    const vertical = this.spec.x !== undefined;
    const attachment = place.attachment ?? (vertical ? "start" : "end");
    const offset = place.offset ?? 0;
    const { size, lineHeight, verticalAlign } = paint;
    // The block's lines after the first.
    const rest = (lineCount(text) - 1) * lineHeight;
    /**
     * The label from `x` as `anchor` says, its block's top, middle, or
     * bottom (as `natural` unless its style says) at `y`.
     */
    const label = (
      x: number,
      y: number,
      anchor: PlacedLabel["anchor"],
      natural: "top" | "middle" | "bottom",
    ): PlacedLabel => {
      if (!verticalAlign && !parts) {
        const dy =
          natural === "top" ? size / 2 : natural === "middle" ? -rest / 2 : -size / 2 - rest;
        return { text, x, y: y + dy, anchor, baseline: "middle" };
      }
      const lines = parts?.lines ?? textLines(text, paint, frame.measure);
      const align = anchor === "middle" ? "center" : anchor;
      // By its baseline as the feature compiler places it (`baseline` is
      // there exactly when the style says "baseline"); else by a side.
      const { at, box } = baseline
        ? baseline.block(lines, { x, y, align }, parts)
        : anchorBlock(
            lines,
            {
              x,
              y,
              align,
              verticalAlign: (verticalAlign ?? natural) as BlockAnchor["verticalAlign"],
              angle: 0,
            },
            paint,
          );
      return { ...at, text, box, parts };
    };
    if (vertical) {
      const x = rule.x1;
      if (place.outside) {
        if (attachment === "start")
          return label(x, frame.plot.y - LABEL_GAP - offset, "middle", "bottom");
        const below = frame.plot.y + frame.plot.height + LABEL_GAP + offset;
        return verticalAlign || parts
          ? label(x, below, "middle", "top")
          : { text, x, y: below, anchor: "middle", baseline: "hanging" };
      }
      const [y, natural] =
        attachment === "start"
          ? [rule.y1 + LABEL_GAP + offset, "top" as const]
          : attachment === "end"
            ? [rule.y2 - LABEL_GAP - offset, "bottom" as const]
            : [(rule.y1 + rule.y2) / 2, "middle" as const];
      return label(x + LABEL_GAP, y, "start", natural);
    }
    const y = rule.y1;
    if (place.outside) {
      // Right-aligned where the labels left of the plot end, or from where those right of it start.
      const edges = frame.outside;
      return attachment === "start"
        ? label((edges?.[0] ?? frame.plot.x - LABEL_GAP) - offset, y, "end", "middle")
        : label(
            (edges?.[1] ?? frame.plot.x + frame.plot.width + LABEL_GAP) + offset,
            y,
            "start",
            "middle",
          );
    }
    // Above the rule by default, below it for "top", on it for "middle".
    const at =
      verticalAlign === "top"
        ? y + LABEL_GAP + offset
        : verticalAlign === "middle"
          ? y
          : y - LABEL_GAP - offset;
    return attachment === "start"
      ? label(rule.x1 + LABEL_GAP, at, "start", "bottom")
      : attachment === "end"
        ? label(rule.x2 - LABEL_GAP, at, "end", "bottom")
        : label((rule.x1 + rule.x2) / 2, at, "middle", "bottom");
  }
}

/** A label option as specs take it: plain text stays a string. */
function labelSpec(label: RuleLabel | undefined): string | RuleLabelSpec | undefined {
  return label as string | RuleLabelSpec | undefined;
}

/**
 * Horizontal rules at `y` or vertical rules at `x`: one at a constant value,
 * or one per row of a table.
 *
 * ```ts
 * rule({ y: 250, label: "SLO" })
 * rule({ y: 250, label: { text: "SLO", place: { attachment: "start", outside: true } } })
 * rule(deploys, { x: "time", label: { field: "version" } })
 * ```
 */
export function rule(options: RuleOptions): ChartMark<Frozen<RuleSpec>>;
export function rule<S extends Schema>(
  table: Table<S>,
  options: RuleDataOptions<S>,
): TableMark<Frozen<RuleSpec>, S>;
export function rule<S extends Schema>(
  first: Table<S> | RuleOptions,
  second?: RuleDataOptions<S>,
): ChartMark<Frozen<RuleSpec>> {
  const table = second ? (first as Table<S>) : undefined;
  // Constant rules may drag; the constructor refuses drag over a table.
  const options = (second ?? first) as RuleDataOptions<S> & Pick<RuleOptions, "drag">;
  refuseUnknown("rule", options, RULE_NAMES);
  const spec = {
    type: "rule",
    ...definedFields(
      {
        ...options,
        x: position(options.x),
        y: position(options.y),
        label: labelSpec(options.label as RuleLabel | undefined),
      },
      [
        "id",
        "itemKey",
        "x",
        "y",
        "stroke",
        "strokeWidth",
        "dash",
        "strokeOpacity",
        "span",
        "label",
        "contributeDomain",
        "legend",
        "zIndex",
        "pick",
        "inspect",
        "axis",
        "facet",
        "panel",
        "clip",
        "drag",
      ],
    ),
  } as unknown as RuleSpec;
  if (table?.name !== undefined && readsTable([spec.x, spec.y, ...(spec.span ?? [])], spec.label))
    spec.data = table.name;
  return made(new RuleMark(spec, table as unknown as Table | undefined), "rule", options);
}

export type { Label };

/** Steps a rule's label that moves takes along its rule: 8 on each side of it. */
const SLIDES = 8;

/**
 * Where a rule's label that moves may go beyond its places (`box`, at
 * `places`: its own and its mirror image across the rule): along the
 * rule away from its end (both ways from its middle; for labels outside
 * the plot, along the plot's edge both ways), a block and a gap at a
 * time, on both sides at each step, all far from the point it labels.
 */
function slides(
  box: Rect,
  places: readonly { dx: number; dy: number }[],
  vertical: boolean,
  attachment: "start" | "center" | "end",
  outside: boolean,
): Moves {
  // Along a vertical rule, steps go down from its start and up from its
  // end; outside the plot, across the axis' labels' run, both ways.
  const along = vertical !== outside;
  const step = (along ? box.height : box.width) + LABEL_GAP;
  const ways = attachment === "center" || outside ? [1, -1] : attachment === "start" ? [1] : [-1];
  const sides = places.length;
  return {
    count: SLIDES * ways.length * sides,
    near: 0,
    at(j) {
      const side = places[j % sides]!;
      const way = ways[Math.floor(j / sides) % ways.length]!;
      const distance = (Math.floor(j / (sides * ways.length)) + 1) * step * way;
      return along
        ? { dx: side.dx, dy: side.dy + distance }
        : { dx: side.dx + distance, dy: side.dy };
    },
  };
}

/** A rule whose label is placed apart from it: its row, the box its label stays in, and the label's text. */
interface ApartRule {
  row: number;
  rule: RuleGeometry;
  bounds: Rect;
  text: string;
  parts: PartText | undefined;
}

/** A label placed apart from its rule: its row, its place by the rule, its request, and its rule's stroke. */
interface ApartLabel {
  row: number;
  at: PlacedLabel;
  request: LabelRequest;
  stroke: string;
}
