// Charts of rows are checked in every line: one missing, or left from the
// poll before, is incorrect whichever it is, and so are breaks sampled away.

import { expect, it } from "vitest";
import { jsonRows, rowSeries } from "../datasets.ts";
import { type Drawn, PALETTE } from "./adapter.ts";
import { linesStroked } from "./breaks.ts";
import { redrawn, seriesOf } from "./expect.ts";
import { pixelsWrong } from "./pixels.ts";

const rows = jsonRows(1_000, 101);
const { x, ys } = rowSeries(rows);
const plot = { left: 0, top: 0, width: 800, height: 400 };
const drawn: Drawn = {
  draws: 1,
  width: 800,
  height: 400,
  plot,
  x: [x[0]!, x[x.length - 1]!],
  y: [Math.min(...ys.flatMap((y) => [...y.filter(Number.isFinite)])), 400],
};

/** Strokes the measures `kept`, broken where values are missing, unless `joined`. */
function paint(kept: number[], joined = false) {
  const context = new OffscreenCanvas(plot.width, plot.height).getContext("2d")!;
  context.fillStyle = "white";
  context.fillRect(0, 0, plot.width, plot.height);
  for (const k of kept) {
    context.beginPath();
    context.strokeStyle = PALETTE[k]!;
    let open = false;
    ys[k]!.forEach((value, i) => {
      if (Number.isNaN(value)) {
        open = joined;
        return;
      }
      const px = ((x[i]! - drawn.x![0]) / (drawn.x![1] - drawn.x![0])) * plot.width;
      const py = (1 - (value - drawn.y![0]) / (drawn.y![1] - drawn.y![0])) * plot.height;
      if (open) context.lineTo(px, py);
      else context.moveTo(px, py);
      open = true;
    });
    context.stroke();
  }
  return context;
}

it("sees a measure missing from the pixels", () => {
  const wrong = (kept: number[]) => {
    const { data } = paint(kept).getImageData(0, 0, plot.width, plot.height);
    const pixel = (px: number, py: number) => {
      const i = (Math.round(py) * plot.width + Math.round(px)) * 4;
      return [data[i]!, data[i + 1]!, data[i + 2]!] as const;
    };
    return pixelsWrong(pixel, drawn, "rows", 3, rows, plot);
  };
  expect(wrong([0, 1, 2])).toBeUndefined();
  expect(wrong([1, 2])).toMatch("series 0");
  expect(wrong([0, 2])).toMatch("series 1");
  expect(wrong([0, 1])).toMatch("series 2");
});

it("sees a measure left from the poll before", () => {
  const expected = seriesOf("rows", rows);
  const before = seriesOf("rows", jsonRows(1_000, 102)).others!;
  const showing = (others: readonly number[]) =>
    redrawn({ ...drawn, series: { ...expected, others } }, 0, expected);
  expect(showing(expected.others!)).toBeUndefined();
  expect(showing([...expected.others!.slice(0, 2), ...before.slice(2)])).toMatch("series 2");
});

it("counts the breaks in the lines stroked, whatever colors are not asked for", async () => {
  const lines = (joined: boolean) =>
    linesStroked(document.body, [PALETTE[0]!, PALETTE[1]!], async () => paint([0, 1, 2], joined));
  expect(await lines(false)).toBe(22);
  expect(await lines(true)).toBe(2);
});
