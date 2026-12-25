import { describe, expect, it } from "vitest";
import { type Drawn, readoutText } from "./adapter.ts";
import {
  type DrawnNodes,
  type DrawnView,
  type HoverTarget,
  hovered,
  networkReading,
  nodeHovered,
  nodeUnder,
  numberFormatProblem,
  numbersIn,
  planeMoved,
  planeZoomed,
  writes,
  writesFor,
} from "./expect.ts";
import { dataBytes } from "./harness.ts";

describe("readouts", () => {
  it("reads numbers with their decimals, grouping, and either minus sign", () => {
    expect(numbersIn("1,234.5 and −0.25, 7")).toEqual([
      { value: 1234.5, decimals: 1 },
      { value: -0.25, decimals: 2 },
      { value: 7, decimals: 0 },
    ]);
  });

  it("refuses a browser that writes numbers unlike English, naming its locale", () => {
    const problem = (locale: string) => numberFormatProblem(new Intl.NumberFormat(locale));
    expect(numbersIn("-1,234,567.5")).toEqual([{ value: -1234567.5, decimals: 1 }]);
    for (const locale of ["en-US", "en-GB"]) expect(problem(locale)).toBeUndefined();
    expect(problem("de-DE")).toMatch(/locale is de-DE, .* as "-1\.234\.567,5"/);
    // Decimal points as in English, but other groups, separators, or digits.
    for (const locale of ["en-IN", "de-CH", "ar-EG"])
      expect(problem(locale)).toContain(`locale is ${locale}`);
  });

  it("takes a value as written to the decimals shown, and no further", () => {
    expect(writes("latency 108.44 ms", 108.43789)).toBe(true);
    expect(writes("latency 108.4 ms", 108.43789)).toBe(true);
    expect(writes("latency 108.4 ms", 108.46)).toBe(false);
    expect(writes("108", 108.6)).toBe(false);
  });

  it("takes a series' value only right after its name", () => {
    const text = "00:04:10 series 1 108.44 series 2 114.79 series 10 208.6";
    expect(writesFor({ text }, "series 1", 108.43789)).toBe(true);
    // Another series' value, "series 10"'s, and the time before it are not series 1's.
    expect(writesFor({ text }, "series 1", 114.79)).toBe(false);
    expect(writesFor({ text }, "series 1", 208.6)).toBe(false);
    expect(writesFor({ text }, "series 1", 10)).toBe(false);
    // A readout that names other series but not this one writes nothing for it.
    expect(writesFor({ text: "series 2 108.44" }, "series 1", 108.43789)).toBe(false);
    // Nor does one that names no series, unless the adapter told the value apart.
    expect(writesFor({ text: "108.44" }, "series 1", 108.43789)).toBe(false);
    expect(writesFor({ text: "t 12:00 108.44 114.79", value: "114.79" }, "series 1", 114.79)).toBe(
      true,
    );
    expect(writesFor({ text: "t 12:00 108.44 114.79", value: "114.79" }, "series 1", 108.44)).toBe(
      false,
    );
    // A name inside another word is not the name.
    expect(writesFor({ text: "data 50.1 a 40.2" }, "a", 50.1)).toBe(false);
    expect(writesFor({ text: "data 50.1 a 40.2" }, "a", 40.2)).toBe(true);
    // Only the number right after the name, with spaces or a colon between.
    expect(writesFor({ text: "series 1 — series 2 108.44" }, "series 1", 2)).toBe(false);
    expect(writesFor({ text: "series 1 — series 2 108.44" }, "series 1", 108.44)).toBe(false);
    expect(writesFor({ text: "series 1: 108.44" }, "series 1", 108.44)).toBe(true);
    // A value told apart must be that number alone.
    expect(writesFor({ text: "—", value: "—" }, "series 1", 0)).toBe(false);
    expect(writesFor({ text: "y 108.44", value: "series 2 108.44" }, "series 1", 2)).toBe(false);
  });

  it("takes a point's y as the readout's last number", () => {
    const drawn: Drawn = {
      draws: 1,
      width: 100,
      height: 100,
      plot: { left: 0, top: 0, width: 100, height: 100 },
      x: [0, 100],
      y: [0, 100],
      readout: { text: "40.0" },
    };
    // The point (40, 30), under the pointer.
    const target: HoverTarget = {
      pointer: { x: 40, y: 70 },
      kind: "scatter",
      data: { x: Float64Array.of(40), y: Float64Array.of(30) },
    };
    expect(hovered(drawn, target)).toMatch(/writes none/);
    expect(hovered({ ...drawn, readout: { text: "(40.0, 30.0)" } }, target)).toBeUndefined();
    expect(hovered({ ...drawn, readout: { text: "30.0" } }, target)).toBeUndefined();
    // A name's digit is not the y: the readout's last number is.
    expect(hovered({ ...drawn, readout: { text: "trace 30 (40, 999)" } }, target)).toMatch(
      /writes none/,
    );
  });

  it("takes a readout unchanged since before the move as the last move's, where no item is named", () => {
    // Series 1's items 0-2, 1 ms apart, all within reach of the pointer at x = 1.
    const data = {
      x: Float64Array.of(0, 1, 2),
      ys: [Float64Array.of(10.5, 11.5, 12.5)],
      names: ["series 1"],
    };
    const drawn: Drawn = {
      draws: 1,
      width: 100,
      height: 100,
      plot: { left: 0, top: 0, width: 2, height: 100 },
      x: [0, 2],
      y: [0, 20],
      readout: { text: "series 1 11.5" },
    };
    const target: HoverTarget = { pointer: { x: 1, y: 50 }, kind: "line", data };
    expect(hovered(drawn, target)).toBeUndefined();
    expect(hovered(drawn, { ...target, before: "series 1 11.5" })).toMatch(/not changed/);
    expect(hovered(drawn, { ...target, before: "series 1 10.5" })).toBeUndefined();
    // A library that names the item is held to it instead.
    const named = { ...drawn, readout: { text: "series 1 11.5", index: 1 } };
    expect(hovered(named, { ...target, before: "series 1 11.5" })).toBeUndefined();
  });

  it("holds a readout to one item in every series it writes", () => {
    // Items 0 and 1 share series 1's value; series 2 tells them apart.
    const data = {
      x: Float64Array.of(0, 1, 2),
      ys: [Float64Array.of(11.5, 11.5, 12.5), Float64Array.of(20.25, 30.75, 40.5)],
      names: ["series 1", "series 2"],
    };
    const drawn: Drawn = {
      draws: 1,
      width: 100,
      height: 100,
      plot: { left: 0, top: 0, width: 2, height: 100 },
      x: [0, 2],
      y: [0, 50],
    };
    // The pointer at x = 1.6 reaches items 1 and 2 (1.5 px), not item 0.
    const target: HoverTarget = { pointer: { x: 1.6, y: 50 }, kind: "line", data };
    const reading = (text: string, more: Partial<Drawn["readout"]> = {}) =>
      hovered({ ...drawn, readout: { text, ...more } }, target);
    expect(reading("series 1 11.5 series 2 30.75")).toBeUndefined();
    // Item 0's readout, left from an earlier move: series 1 matches item 1, series 2 none.
    expect(reading("series 1 11.5 series 2 20.25")).toMatch(/writes none/);
    // Each series from another item is no item at all.
    expect(reading("series 1 12.5 series 2 30.75")).toMatch(/writes none/);
    // A readout writing series 1 alone is held to series 1 alone.
    expect(reading("series 1 11.5")).toBeUndefined();
    // A library naming the item is held to that item in every series, too.
    expect(reading("series 1 11.5 series 2 30.75", { index: 1 })).toBeUndefined();
    expect(reading("series 1 11.5 series 2 20.25", { index: 1 })).toMatch(/not write item 1/);
    expect(reading("series 1 11.5 series 2 20.25", { index: 0 })).toMatch(/names item 0/);
    // One telling series 1's value apart is held to series 1.
    expect(reading("x 1 11.5 series 2 20.25", { value: "11.5" })).toBeUndefined();
  });

  it("keeps a readout's text nodes apart, so a name does not run into its value", () => {
    const tooltip = document.createElement("div");
    tooltip.innerHTML = "<b>series 1</b><span>108.44</span>";
    expect(tooltip.textContent).toBe("series 1108.44");
    expect(readoutText(tooltip)).toBe("series 1 108.44");
    expect(writes(readoutText(tooltip), 108.43789)).toBe(true);
  });
});

describe("source data bytes", () => {
  it("counts typed arrays' bytes and strings' UTF-16 units, each array once", () => {
    const x = new Float64Array(10);
    const data = { x, ys: [new Float64Array(10), new Float32Array(10)], names: ["ab", "c"] };
    // 80 + 80 + 40 bytes of numbers, 3 code units of names.
    expect(dataBytes(data)).toBe(206);
    // Two charts sharing an x column count it once.
    expect(dataBytes([{ x }, { x }])).toBe(80);
    // Views of one buffer count its bytes once, overlapping or not.
    const buffer = new Float64Array(10);
    expect(dataBytes([buffer.subarray(0), buffer.subarray(2, 6), buffer.subarray(8)])).toBe(80);
    expect(dataBytes([buffer.subarray(0, 4), buffer.subarray(6)])).toBe(64);
  });
});

describe("networks", () => {
  const nodesAt = (points: [number, number][], reach = 4): DrawnNodes => ({
    count: points.length,
    x: (node) => points[node]![0],
    y: (node) => points[node]![1],
    radius: () => 3,
    reach,
  });

  it("takes the topmost node holding the pointer, else the nearest edge within reach", () => {
    // Nodes 0 and 1 both hold (10, 10); 1 is drawn above.
    const nodes = nodesAt([
      [10, 10],
      [11, 10],
      [30, 10],
    ]);
    expect(nodeUnder(nodes, { x: 10, y: 10 })).toBe(1);
    // 5 px from node 2's center is 2 px from its edge: within Herceg's reach, beyond ECharts' none.
    expect(nodeUnder(nodes, { x: 35, y: 10 })).toBe(2);
    expect(nodeUnder(nodesAt([[30, 10]], 0), { x: 35, y: 10 })).toBe(-1);
    // Of two edges as near, the later node.
    expect(
      nodeUnder(
        nodesAt([
          [0, 0],
          [10, 0],
        ]),
        { x: 5, y: 0 },
      ),
    ).toBe(1);
    expect(nodeUnder(nodes, { x: 60, y: 60 })).toBe(-1);
  });

  it("reads a node, a link, or nothing from a readout", () => {
    expect(networkReading("n42 3 links")).toEqual({ kind: "node", node: 42 });
    expect(networkReading("n1 — n2 1")).toEqual({ kind: "link" });
    expect(networkReading("n1 > n2")).toEqual({ kind: "link" });
    expect(networkReading("")).toEqual({ kind: "none" });
    // A name inside another word is not a node's.
    expect(networkReading("an12 x")).toEqual({ kind: "none" });
  });

  it("says what a network's readout gets wrong, a target gone apart", () => {
    const nodes = nodesAt([
      [10, 10],
      [40, 10],
    ]);
    expect(nodeHovered(nodes, "n1 2 links", { x: 40, y: 10 })).toBeUndefined();
    expect(nodeHovered(nodes, "n0 2 links", { x: 40, y: 10 })).toBe("the readout names n0, not n1");
    expect(nodeHovered(nodes, "", { x: 40, y: 10 })).toBe("the readout names no node, not n1");
    expect(nodeHovered(nodes, "n0 — n1 1", { x: 40, y: 10 })).toBe(
      "the readout names a link, not n1",
    );
    expect(nodeHovered(nodes, "", { x: 25, y: 30 })).toBe("no node is under the pointer");
    expect(nodeHovered(nodes, "n1 2 links", { x: 25, y: 30 })).toBe(
      "no node is under the pointer, but the readout names n1",
    );
  });

  const view: DrawnView = { cx: 0, cy: 0, ux: 0.5, uy: 0.25, px: 600, py: 450 };

  it("takes a pan as the view's middle moved against the drag, within half a pixel", () => {
    // A drag of 20 px right and 8 down shows the plane 10 units left and 2 up of where it was.
    expect(planeMoved({ ...view, cx: -10, cy: -2 }, view, 20, 8)).toBeUndefined();
    expect(planeMoved({ ...view, cx: -10.2, cy: -2 }, view, 20, 8)).toBeUndefined();
    expect(planeMoved({ ...view, cx: -10.3, cy: -2 }, view, 20, 8)).toMatch(/middle/);
    expect(planeMoved(view, view, 20, 8)).toMatch(/middle/);
  });

  it("refuses a pan that changed the view's scale, or where it is drawn", () => {
    const moved = { ...view, cx: -10, cy: -2 };
    expect(planeMoved({ ...moved, ux: 5, uy: 2.5 }, view, 20, 8)).toMatch(/scale/);
    expect(planeMoved({ ...moved, uy: 0.3 }, view, 20, 8)).toMatch(/scale/);
    expect(planeMoved({ ...moved, px: 610 }, view, 20, 8)).toMatch(/drawn at/);
    // A refit while laying out may change one axis of a view that keeps the other, not both.
    expect(planeMoved({ ...moved, uy: 0.3 }, view, 20, 8, true)).toBeUndefined();
    expect(planeMoved({ ...moved, ux: 5, uy: 2.5 }, view, 20, 8, true)).toMatch(/scale/);
  });

  it("takes a zoom as the point under the pointer kept, both axes scaled alike the way asked", () => {
    const pointer = { x: 700, y: 400 };
    // Zoomed in twice at the pointer: the plane point there, (50, -12.5), stays drawn there.
    const [ax, ay] = [view.cx + 100 * view.ux, view.cy - 50 * view.uy];
    const zoomed = { ...view, ux: 0.25, uy: 0.125, cx: ax - 100 * 0.25, cy: ay + 50 * 0.125 };
    expect(planeZoomed(zoomed, view, pointer, true)).toBeUndefined();
    expect(planeZoomed(zoomed, view, pointer, false)).toMatch(/not out/);
    // Zoomed at the middle instead: the point under the pointer moved.
    expect(planeZoomed({ ...view, ux: 0.25, uy: 0.125 }, view, pointer, true)).toMatch(/moved/);
    // One axis alone.
    expect(planeZoomed({ ...zoomed, uy: 0.25 }, view, pointer, true)).toMatch(/axes/);
  });
});
