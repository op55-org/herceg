import {
  type Formatter,
  numberTickLabels,
  timeTickLabels,
  timeValueFormatter,
  wholeFirst,
} from "../format/format.ts";
import { plainFormatter } from "../format/plain.ts";
import type { TimeZone } from "../format/zone.ts";
import type { AxisOptions } from "../guides/options.ts";
import {
  fitApart,
  fitText,
  type MeasureText,
  nameHeight,
  shapedMeasure,
  textHeight,
  textWidth,
} from "../layout/text.ts";
import type { Breaks } from "../lod/m4.ts";
import type { AxisBands } from "../marks/mark.ts";
import {
  BandScale,
  type LabelledTicks,
  LinearScale,
  LogScale,
  niceDomain,
  niceLogDomain,
  type PositionScale,
} from "../scale/scale.ts";
import { shownExtent } from "../scale/ticks.ts";
import {
  type CalendarScale,
  niceTimeDomain,
  TIME_UNIT_MS,
  TimeScale,
  type TimeUnit,
} from "../scale/time.ts";
import type { AxisTick, Rect, SegmentGeometry } from "../scene/scene.ts";
import type { Weekday, XAxisSpec } from "../spec/spec.ts";
import type { TextPaint } from "../style/style.ts";

export type AxisType = "linear" | "log" | "time" | "band";

export interface AxisPlan {
  scale: PositionScale;
  ticks: number[];
  labels: string[];
  /** The domain ticks were chosen in (see `planAxis`); none for band axes. */
  within?: readonly [number, number];
  /**
   * What a continuous axis was planned with, and for how many ticks, so it
   * can be planned again over other domains (as values move between scenes).
   */
  context?: AxisContext;
  count?: number;
  /**
   * The pixels its domain was padded over (`AxisContext.padding`): the
   * shortest of the plots sharing it, over which views read back from
   * any of them are unpadded.
   */
  padded?: number | undefined;
  /**
   * Whether its domain was fitted to what its marks draw, neither set nor
   * viewed: nothing drawn lies past its ends but strokes and glyphs
   * reaching over them.
   */
  fitted?: boolean | undefined;
  /**
   * A band axis' every band as written, its fields' display text where
   * they agree on it (`labels` holds its ticks'), for axes labeling every
   * band.
   */
  texts?: readonly string[] | undefined;
  /**
   * The fewest bands its labels are apart, for a line each (labels of
   * several lines may stand further apart), and the most pixels its names
   * take: a share of the chart's width along y, and along x, where some are
   * left out, of the plot's.
   */
  every?: number | undefined;
  most?: number | undefined;
  /**
   * For an axis of categories along x whose names do not fit flat on a line
   * each: the angle its labels are drawn at (0 for names broken into
   * lines), which write every name they keep (`planNames`).
   */
  angle?: number | undefined;
  /**
   * Where its first label is written whole (a time axis' year and day),
   * that label as the others are written (`TickPlan.lead`), which axes
   * write in its place where a room or the chart's edge leaves no space
   * for it whole.
   */
  lead?: string | undefined;
}

export interface AxisContext {
  type: AxisType;
  spec: AxisOptions | undefined;
  zone: TimeZone;
  /** The day weeks start on, "mon" where it is not given (the chart's `weekStart`). */
  weekStart?: Weekday | undefined;
  locale: string | undefined;
  /** Time a time axis leaves out, resolved in `zone` (scale/breaks.ts). */
  breaks?: AxisBreaks | undefined;
  /**
   * How fine its automatic ticks may go (`TicksSpec.finest`, which the
   * guide compiler checks): a step on number axes, a unit on time axes.
   */
  finest?: number | TimeUnit | undefined;
  /**
   * Whether its settings choose its ticks (every, values, a function),
   * which are chosen over the domain where automatic ones would tick a
   * lone instant (see `planAxis`).
   */
  chosen?: boolean | undefined;
  /**
   * The ticks and labels of `ticker` (the scale over the domain ticks are
   * chosen in) for about `count` ticks, for axes whose ticks or format the
   * guide compiler plans (forms other than a count and Intl options):
   * `auto` where the ticks are automatic, which fit their labels as the
   * model's own do.
   */
  plan?: ((ticker: PositionScale, count: number) => TickPlan) | undefined;
  /**
   * Whether two neighbouring labels stand too close where they are drawn,
   * set where their paints are known: automatic ticks then take the finest
   * interval at which none do (see `planAxis`).
   */
  meets?: LabelsMeet | undefined;
  /**
   * How one value is written, where the guide compiler writes them; `own`
   * is true for an explicit `tooltipFormat`, false for an inherited field
   * format. Field displays do not write over explicit formats.
   */
  formatValue?: (Formatter & { readonly own?: boolean }) | undefined;
  /**
   * Padding the axis' settings give (the guide compiler's, other than
   * "auto"), in place of the room marks ask for at its ends.
   */
  padding?: AxisPadding | undefined;
}

/**
 * An axis' explicit padding (guides/padding.ts): the domain shown for a
 * domain or view over `pixels`, and the view a domain shown is padding.
 */
export interface AxisPadding {
  pad(domain: readonly [number, number], pixels: number): [number, number];
  unpad(domain: readonly [number, number], pixels: number): [number, number];
}

/**
 * An axis' ticks and their labels; from a planner, `auto` where it chose
 * the ticks, and where its first label is written whole (a time axis'
 * year and day, `wholeFirst`), `lead`, that label as the others are
 * written: labels it meets only for being whole are left blank, their
 * ticks kept, rather than the axis taking a coarser interval.
 */
export interface TickPlan {
  ticks: number[];
  labels: string[];
  auto?: boolean | undefined;
  lead?: string | undefined;
}

/**
 * Whether neighbouring labels `a` and `b`, in tick order, stand too close
 * as drawn; their positions are pixels from the low end of the plan's
 * range (its plot's left or top), so a plan judged once holds wherever its
 * plot stands.
 */
export type LabelsMeet = (a: AxisTick, b: AxisTick) => boolean;

/** A time axis' breaks as axes use them; implemented by scale/breaks.ts. */
export interface AxisBreaks extends Breaks {
  /** Decorative segments behind data, thinned on the final panel scale. */
  seams?(
    scale: PositionScale,
    plot: Rect,
    options: NonNullable<XAxisSpec["seams"]>,
    color: string,
  ): SegmentGeometry | undefined;
  /**
   * A time scale over `domain` that leaves the breaks out, its ticks no
   * finer than `finest`, its weeks starting on `weekStart`.
   */
  scale(
    domain: readonly [number, number],
    range: readonly [number, number],
    finest?: TimeUnit,
    weekStart?: Weekday,
  ): PositionScale;
  /** `domain` changed by `change` in positions (time shown), as room at its ends is. */
  inPositions(
    domain: [number, number],
    change: (positions: [number, number]) => [number, number],
  ): [number, number];
  /**
   * `domain`, or when it shows no time (it is inside a break), the hour
   * either side of the break's seam; refused when `configured`.
   */
  showing(domain: [number, number], configured: boolean): [number, number];
}

/** Widens empty or zero-width domains so a scale can be built. */
export function usableDomain(
  domain: readonly [number, number] | undefined,
  type: AxisType,
): [number, number] {
  if (!domain) return type === "log" ? [1, 10] : [0, 1];
  const [lo, hi] = domain;
  if (lo !== hi) return [lo, hi];
  // A decade either side; an end stays on the value where a decade past it would underflow or overflow.
  if (type === "log") return [lo / 10 > 0 ? lo / 10 : lo, lo * 10 < Infinity ? lo * 10 : lo];
  if (type === "time") return [lo - 3_600_000, lo + 3_600_000];
  const pad = lo === 0 ? 1 : Math.abs(lo) * 0.1;
  return [lo - pad, lo + pad];
}

/**
 * The domain of a fitted axis that measures values over their `extent`:
 * values that differ by rounding alone are drawn level, as equal ones are.
 */
export function valueDomain(
  extent: readonly [number, number] | undefined,
  type: AxisType,
): [number, number] {
  return usableDomain(extent && type !== "time" ? shownExtent(extent) : extent, type);
}

/**
 * Where a fitted time axis whose marks place one instant (an `extent` of
 * no width) chooses its automatic ticks: at that instant alone, not across
 * the hour either side `usableDomain` shows (see `planAxis`).
 */
export function loneInstant(
  extent: readonly [number, number] | undefined,
  type: AxisType,
): [number, number] | undefined {
  return type === "time" && extent && extent[0] === extent[1] ? [extent[0], extent[0]] : undefined;
}

/** Applies the axis' nice option to a domain: its ends on ticks no finer than its `finest`. */
export function niceAxisDomain(
  domain: [number, number],
  context: AxisContext,
  count: number,
  nice: boolean,
): [number, number] {
  if (!nice) return domain;
  const { type, finest } = context;
  if (type === "log") return niceLogDomain(domain[0], domain[1]);
  if (type === "time") {
    const breaks = context.breaks;
    // With breaks, the interval follows the time shown.
    const span = breaks && breaks.collapse(domain[1]) - breaks.collapse(domain[0]);
    return niceTimeDomain(
      domain[0],
      domain[1],
      count,
      context.zone,
      span,
      finest as TimeUnit,
      context.weekStart,
    );
  }
  return niceDomain(domain[0], domain[1], count, finest as number);
}

export function createScale(
  context: AxisContext,
  domain: readonly [number, number],
  range: readonly [number, number],
): PositionScale {
  const { type, breaks, finest } = context;
  if (type === "log") return new LogScale(domain, range);
  const { weekStart } = context;
  if (type === "time" && breaks) return breaks.scale(domain, range, finest as TimeUnit, weekStart);
  if (type === "time")
    return new TimeScale(domain, range, context.zone, finest as TimeUnit, weekStart);
  return new LinearScale(domain, range, finest as number);
}

/**
 * Ticks and labels for a scale over `domain`. Ticks are chosen in `within`
 * (part of the domain): a domain rounded to nice values and then widened
 * for glyphs keeps the nice values as its ticks, while choosing in the
 * widened domain could step past them (a span just over a threshold takes
 * a coarser step, and a short axis can keep only one tick). A `within` of
 * one value (a lone instant, fitted) is the one automatic ticks tick;
 * ticks the settings choose are chosen in the domain.
 */
export function planAxis(
  context: AxisContext,
  domain: readonly [number, number],
  range: readonly [number, number],
  count: number,
  within: readonly [number, number] = domain,
): AxisPlan {
  const scale = createScale(context, domain, range);
  const ticksIn = context.chosen && within[0] === within[1] ? domain : within;
  const ticker = ticksIn === domain ? scale : createScale(context, ticksIn, range);
  const planned = (n: number) => ticksOf(context, ticker, n);
  let plan = planned(count);
  const { meets } = context;
  if (meets && (!context.plan || plan.auto))
    plan = fitted(plan, planned, count, scale, meets, ticker);
  else if (meets && plan.lead !== undefined) plan = cleared(plan, scale, meets);
  const { ticks, labels, lead } = plan;
  return { scale, ticks, labels, within: ticksIn, context, count, lead };
}

/** Pixels kept between neighbouring labels side by side, as "hide" keeps them (guides/axes.ts). */
const PAD = 4;

/**
 * Whether neighbouring labels overlap as the model's axes draw them, in any
 * of `paints`, as "hide" judges them: centred on their ticks, across the
 * plot by their widths (no narrower than their shapes, `shapedMeasure`),
 * PAD apart; along it by their blocks' heights, their lines' leading
 * keeping them apart; with their boxes.
 */
export function labelsMeet(
  paints: readonly TextPaint[],
  measure: MeasureText,
  across: boolean,
): LabelsMeet {
  const shaped = shapedMeasure(measure);
  // Each label is the second of one pair and the first of the next.
  let last = "";
  let size = 0;
  const sizeOf = (label: string) => {
    if (label !== last) {
      last = label;
      size = Math.max(
        ...paints.map((paint) =>
          across ? textWidth(label, paint, shaped) : textHeight(paint, label),
        ),
      );
    }
    return size;
  };
  const pad = across ? PAD : 0;
  return (a, b) => {
    const half = sizeOf(a.label) / 2;
    return Math.abs(b.position - a.position) < half + sizeOf(b.label) / 2 + pad;
  };
}

/**
 * `plan`'s labels as drawn on `scale`, those meeting the one kept before
 * them left blank; `crowded` where one of those is blank for more than
 * meeting the first label, written whole, that its plain text would not
 * meet (`TickPlan.lead`). Undefined where no labels meet.
 */
function thinned(
  { ticks, labels, lead }: TickPlan,
  scale: PositionScale,
  meets: LabelsMeet,
): { labels: string[]; crowded: boolean } | undefined {
  const low = Math.min(...scale.range);
  let first: AxisTick | undefined;
  let last: AxisTick | undefined;
  let out: string[] | undefined;
  let crowded = false;
  labels.forEach((label, k) => {
    if (!label) return;
    const tick = { position: scale.map(ticks[k]!) - low, value: ticks[k]!, label };
    if (!last || !meets(last, tick)) {
      last = tick;
      first ??= tick;
      return;
    }
    out ??= labels.slice();
    out[k] = "";
    if (last !== first || lead === undefined || meets({ ...first, label: lead }, tick))
      crowded = true;
  });
  return out && { labels: out, crowded };
}

/**
 * Chosen ticks' `plan`, drawn as given, but for the labels after its first
 * that the first meets only for being written whole (`TickPlan.lead`),
 * left blank.
 */
function cleared(plan: TickPlan, scale: PositionScale, meets: LabelsMeet): TickPlan {
  const { ticks, labels, lead } = plan;
  const k = labels.findIndex((label) => label !== "");
  if (lead === undefined || k < 0) return plan;
  const low = Math.min(...scale.range);
  const at = (j: number) => ({
    position: scale.map(ticks[j]!) - low,
    value: ticks[j]!,
    label: labels[j]!,
  });
  const first = at(k);
  const plain = { ...first, label: lead };
  let out: string[] | undefined;
  for (let j = k + 1; j < labels.length; j++) {
    if (!labels[j]) continue;
    // Labels differ in width: one past a label the first clears may still meet it.
    const tick = at(j);
    if (!meets(first, tick) || meets(plain, tick)) continue;
    out ??= labels.slice();
    out[j] = "";
  }
  return out ? { ...plan, labels: out } : plan;
}

/** `plan` with the labels its first label meets only for being whole left blank, where only those meet. */
function led(plan: TickPlan, scale: PositionScale, meets: LabelsMeet): TickPlan | undefined {
  const thin = thinned(plan, scale, meets);
  return !thin ? plan : thin.crowded ? undefined : { ...plan, labels: thin.labels };
}

/**
 * Automatic ticks whose labels do not meet (`meets`, where `scale` draws
 * them), but for those the first label meets only for being written
 * whole, left blank (`TickPlan.lead`): `plan`, planned for `count`, where
 * none of its labels do; else the first plan for each of the eight whole
 * counts below that fits, or on an axis with breaks, whose thinning can
 * keep a finer interval at a lower count, the fitting plan of those eight
 * with the finest interval (and of those the most ticks); past those,
 * plans for half the count, and half again, until one fits. At one tick's
 * count, or where coarser plans have no ticks, the last plan with ticks is
 * kept, its labels still meeting the one kept before them left blank. A
 * plan the same as the last one judged is not judged again.
 */
function fitted(
  plan: TickPlan,
  planned: (count: number) => TickPlan,
  count: number,
  scale: PositionScale,
  meets: LabelsMeet,
  ticker: PositionScale,
): TickPlan {
  // The last plan judged, and it as it fits, if it does: a plan the same as
  // it is not judged again. A plan of no ticks (coarser steps can leave the
  // domain none) fits nothing: the last with ticks is kept, labels blanked.
  let judged = plan;
  let fitting = led(plan, scale, meets);
  if (fitting) return fitting;
  const fits = (p: TickPlan) => {
    if (p.ticks.length === 0) return undefined;
    const same =
      p.ticks.length === judged.ticks.length &&
      p.ticks.every((t, k) => t === judged.ticks[k] && p.labels[k] === judged.labels[k]);
    if (!same) fitting = led(p, scale, meets);
    judged = p;
    return fitting;
  };
  const broken = ticker.breaks !== undefined;
  let best: TickPlan | undefined;
  let finest = Number.POSITIVE_INFINITY;
  let n = count;
  while (n > Math.max(1, count - 8)) {
    const p = fits(planned(--n));
    if (!p) continue;
    if (!broken) return p;
    // The interval its ticks were planned at, which a format's labels may have coarsened.
    const interval =
      (ticker as CalendarScale).intervalOf?.(p.ticks)?.duration ?? Number.POSITIVE_INFINITY;
    if (!best || interval < finest || (interval === finest && p.ticks.length > best.ticks.length)) {
      best = p;
      finest = interval;
    }
  }
  if (best) return best;
  while (n > 1) {
    n = Math.floor(n / 2);
    const p = fits(planned(n));
    if (p) return p;
  }
  return { ...judged, labels: thinned(judged, scale, meets)?.labels ?? judged.labels };
}

/** `ticker`'s ticks and labels for about `count` ticks, as `context` plans them. */
function ticksOf(context: AxisContext, ticker: PositionScale, count: number): TickPlan {
  if (context.plan) return context.plan(ticker, count);
  const format = context.spec?.format;
  const time = ticker.type === "time" ? (ticker as CalendarScale) : undefined;
  if (format) {
    const write = writerOf(context, format);
    return writtenTicks(ticker, count, (values) => values.map(write));
  }
  const auto = autoTicks(ticker, count);
  const { ticks, labelled } = auto;
  if (time) {
    const { zone, locale } = context;
    const interval = time.interval(count);
    const contexts = time.tickContexts?.(ticks);
    // Repeats are judged as written, before the first is written whole.
    const labels = blankRepeats(timeTickLabels(ticks, interval, zone, locale, contexts));
    return {
      ticks,
      labels: wholeFirst(ticks, labels, interval, zone, locale, contexts),
      lead: labels.find((label) => label !== ""),
    };
  }
  // Log ticks each with the decimals it needs ("0.2", "1", "1,000"), repeats
  // judged among the labelled ones.
  const labels = numberTickLabels(labelledOf(ticks, labelled), context.locale, !!labelled);
  return { ticks, labels: spread(auto, blankRepeats(labels)) };
}

/**
 * `ticker`'s automatic ticks for about `count`, and on log scales which of
 * them are labelled (`LogScale.labelledTicks`).
 */
export function autoTicks(ticker: PositionScale, count: number): LabelledTicks {
  return ticker instanceof LogScale ? ticker.labelledTicks(count) : { ticks: ticker.ticks(count) };
}

/** The items of labelled ticks, where `labelled` says; all without it. */
export function labelledOf<T>(items: T[], labelled: readonly boolean[] | undefined): T[] {
  return labelled ? items.filter((_, k) => labelled[k]) : items;
}

/** `labels` of the labelled ones of `ticks`, in place among blanks for the others. */
export function spread({ ticks, labelled }: LabelledTicks, labels: string[]): string[] {
  let n = 0;
  return labelled ? ticks.map((_, k) => (labelled[k] ? labels[n++]! : "")) : labels;
}

/**
 * About `count` ticks of `ticker` and their labels as `write` writes them:
 * the labelled ones alone, where a log scale leaves some blank. Where
 * labelled neighbors read alike, a coarser interval the format tells apart
 * takes their place if it has ticks in view (a date-only format steps by
 * days, not hours). A tick is its value, never its text: labels still
 * repeating the one before are left blank, and their ticks and grid lines
 * kept ("Apr" of two years are two ticks).
 */
export function writtenTicks(
  ticker: PositionScale,
  count: number,
  write: (values: number[]) => string[],
): { ticks: number[]; labels: string[] } {
  const written = (plan: LabelledTicks) =>
    blankRepeats(write(labelledOf(plan.ticks, plan.labelled)));
  let plan = autoTicks(ticker, count);
  let labels = written(plan);
  const runs = labels.filter((label, i) => !i || label).length;
  const coarser =
    runs < labels.length ? autoTicks(ticker, (count * runs) / labels.length) : undefined;
  if (coarser?.ticks.length) {
    plan = coarser;
    labels = written(plan);
  }
  return { ticks: plan.ticks, labels: spread(plan, labels) };
}

/** `labels` with those equal to the one before them left blank. */
export function blankRepeats(labels: string[]): string[] {
  return labels.map((label, i) => (i > 0 && label !== "" && label === labels[i - 1] ? "" : label));
}

/** `plan` for a panel `offset` pixels along: the same ticks and labels on a moved range. */
export function shiftPlan(plan: AxisPlan, context: AxisContext, offset: number): AxisPlan {
  if (offset === 0) return plan;
  const { scale } = plan;
  const range: [number, number] = [scale.range[0] + offset, scale.range[1] + offset];
  const moved =
    scale instanceof BandScale
      ? new BandScale(scale.categories, range, scale.padding)
      : createScale(context, scale.domain, range);
  return { ...plan, scale: moved };
}

/**
 * Formatter for single values on this axis, as tooltips, the keyboard, and
 * crosshair labels write them: its `tooltipFormat` (where the guide
 * compiler gives one, the format of the fields on it), else `fallback`.
 * Its `format` writes tick labels alone.
 */
export function valueFormatter(context: AxisContext, fallback: Formatter): Formatter {
  if (context.formatValue) return context.formatValue;
  const format = context.spec?.tooltipFormat;
  return format ? writerOf(context, format) : fallback;
}

/** Writes values of `context`'s axis in `format`, of the forms the guide compiler leaves. */
function writerOf({ type, zone, locale }: AxisContext, format: object): Formatter {
  return plainFormatter(format, type === "time", zone, locale);
}

/**
 * How tooltips write values of a continuous axis of `context` over
 * `scale`: as its settings say, else times as precisely as the scale
 * resolves them and numbers by `numbers`.
 */
export function tooltipFormatter(
  context: AxisContext,
  scale: PositionScale,
  numbers: Formatter,
): Formatter {
  return valueFormatter(
    context,
    context.type === "time"
      ? timeValueFormatter(timeUnitFor(scale), context.zone, context.locale)
      : numbers,
  );
}

/**
 * Precision for time values in tooltips: finer when each pixel covers less
 * time (on axes with breaks, less time shown).
 */
function timeUnitFor(scale: PositionScale): TimeUnit {
  const perPixel = Math.abs(1 / scale.mapping().factor);
  if (perPixel < TIME_UNIT_MS.second) return "millisecond";
  if (perPixel < TIME_UNIT_MS.minute) return "second";
  if (perPixel < TIME_UNIT_MS.day) return "minute";
  return "day";
}

/**
 * About how many ticks an axis of `context` takes over `size` pixels,
 * across the plot (x) or along it (y): its count (see `wholeCount`), else
 * one per 80 pixels across (100 for times) or 45 along.
 */
export function tickCountOf({ type, spec }: AxisContext, size: number, across: boolean): number {
  // Contexts hold counts: the guide compiler plans the other forms.
  const given = spec?.ticks as number | undefined;
  return given !== undefined
    ? wholeCount(given, size)
    : Math.max(2, Math.round(size / (across ? (type === "time" ? 100 : 80) : 45)));
}

/**
 * A count of ticks given for an axis `pixels` long, as it is planned and its
 * domain rounded: whole, and from one to one for every two pixels, so that
 * plans for counts far past what an axis can show stay bounded.
 */
export function wholeCount(count: number, pixels: number): number {
  return Math.max(1, Math.min(Math.round(count), Math.floor(pixels / 2)));
}

/**
 * A band axis along y over `bands`, labeled with their texts (its scale's
 * categories stay their labels) in `paint`, shortened to `most` pixels as
 * `measure` measures them. Labels are thinned to every k-th band so that
 * neighbors, with all their lines and boxes, do not meet.
 */
export function planBandAxis(
  bands: AxisBands,
  range: readonly [number, number],
  padding: number,
  paint: TextPaint,
  most: number,
  measure: MeasureText,
): AxisPlan {
  const { labels, texts } = bands;
  const scale = new BandScale(labels, range, padding);
  const step = Math.max(1e-9, Math.abs(scale.step));
  const every = Math.max(1, Math.ceil(nameHeight(paint) / step));
  // Each is written once, to find whether it meets another and as it is drawn.
  const names: string[] = [];
  for (let apart = every; ; apart++) {
    const ticks: number[] = [];
    let meet = false;
    // Where the last one written ends: blank ones draw nothing to meet.
    let end = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < labels.length; i += apart) {
      ticks.push(i);
      names[i] ??= fitText(texts[i]!, most, measure, paint.css);
      if (names[i]) {
        const half = nameHeight(paint, names[i]) / 2;
        meet ||= i * step - half < end;
        end = i * step + half;
      }
    }
    if (meet) continue;
    const written = ticks.map((i) => texts[i]!);
    const shown = fitApart(written, (k, middle) =>
      middle ? fitText(written[k]!, most, measure, paint.css, false, true) : names[ticks[k]!]!,
    );
    return { scale, ticks, labels: shown, texts, every, most };
  }
}
