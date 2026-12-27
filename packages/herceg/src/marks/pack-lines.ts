// Lines within bands (`pack`): rows of a band that overlap along the other
// axis stand side by side, each in the first line free where it starts.

/** A row to pack: its band (or part of one), and its span along the other axis. */
export interface Span {
  readonly row: number;
  readonly group: number;
  readonly start: number;
  readonly end: number;
}

/** Where packed rows stand, and how many lines the busiest group needs: at least one. */
export interface Lines {
  /** How many lines each row stands from its group's middle: a group needing fewer than `count` is centered. */
  readonly of: ReadonlyMap<number, number>;
  readonly count: number;
}

/**
 * Packs `spans` in order of start, then row. Spans that touch share a
 * line, unless they start together, as events at one time do.
 */
export function packLines(spans: Span[]): Lines {
  spans.sort((a, b) => a.group - b.group || a.start - b.start || a.row - b.row);
  const of = new Map<number, number>();
  let count = 1;
  for (let i = 0; i < spans.length; ) {
    const first = i;
    const { group } = spans[i]!;
    // The last span in each line, and a place none of them ends before.
    const lines: Span[] = [];
    let release = Infinity;
    // The last start that found every line taken: others starting there find the same.
    let full: number | undefined;
    for (; spans[i]?.group === group; i++) {
      const span = spans[i]!;
      let line = -1;
      // While none is free, as where all overlap, none is looked through.
      if (release <= span.start && full !== span.start) {
        line = lines.findIndex((last) => last.end <= span.start && last.start < span.start);
        if (line >= 0) lines[line] = span;
        else {
          full = span.start;
          release = lines.reduce((end, last) => Math.min(end, last.end), Infinity);
        }
      }
      if (line < 0) {
        line = lines.push(span) - 1;
        release = Math.min(release, span.end);
      }
      of.set(span.row, line);
    }
    count = Math.max(count, lines.length);
    for (let j = first; j < i; j++) {
      const { row } = spans[j]!;
      of.set(row, of.get(row)! - (lines.length - 1) / 2);
    }
  }
  return { of, count };
}
