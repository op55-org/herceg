// Category names along x: flat, in lines, or turned, before any is left out
// (model/category-names.ts).

import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { axis } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { facet } from "../../src/model/facet.ts";
import { textBox } from "../../src/model/pick.ts";
import type { AxisGuide, Scene, TextItem } from "../../src/scene/scene.ts";
import { building } from "../helpers/build.ts";

const build = building(600, 240, { compiled: true });

const chart = (names: readonly string[]) => {
  const data = table({ name: [...names], v: names.map((_, i) => i + 1) });
  return { marks: [bar(data, { x: "name", y: "v" })] };
};
const SHOP = ["Electronics", "Home and garden", "Clothing", "Toys and games", "Books"];
const DEPARTMENTS = Array.from({ length: 10 }, (_, i) => `Department ${i}`);
const YEARS = Array.from({ length: 17 }, (_, i) => `${2010 + i}`);
const TENTHS = Array.from({ length: 9 }, (_, i) => (i / 10).toFixed(1));
const CODES = "US DE FR UK IT ES NL SE PL BE AT CH DK FI NO PT".split(" ");
const stations = (count: number) => Array.from({ length: count }, (_, i) => `Station ${i}`);

const across = (scene: Scene, panel = 0): AxisGuide =>
  scene.panels[panel]!.axes.find(({ side }) => side === "bottom" || side === "top")!;
/** The names drawn, their line breaks as "/". */
const names = (scene: Scene) =>
  across(scene).ticks.flatMap(({ label }) => (label ? [label.replaceAll("\n", "/")] : []));
const angle = (scene: Scene) =>
  across(scene).items.find((item): item is TextItem => item.type === "text")!.angle;

describe("category names along y", () => {
  it.each([{}, { guides: [axis({ scale: "y" })] }])("are written at each line they fit", (own) => {
    const data = table({ name: stations(12), v: stations(12).map((_, i) => i) });
    const drawn = (height: number) => {
      const { scene } = build({ marks: [bar(data, { x: "v", y: "name" })], ...own }, 343, height);
      const left = scene.panels[0]!.axes.find(({ side }) => side === "left")!;
      return left.ticks.filter(({ label }) => label).length;
    };
    // Bands of 13.9 px for 12 px text, then of 13.4.
    expect([206, 200].map(drawn)).toEqual([12, 6]);
  });
});

describe("category names along x", () => {
  it.each([
    [900, SHOP, 0, SHOP],
    [420, SHOP, 0, ["Electronics", "Home and/garden", "Clothing", "Toys and/games", "Books"]],
    [300, SHOP, -45, ["Electronics", "Home and ga…", "Clothing", "Toys and ga…", "Books"]],
    [500, stations(24), -90, stations(24)],
    // Bands narrower than a line: every second, still turned.
    [500, stations(48), -90, stations(48).filter((_, i) => i % 2 === 0)],
    // As many as fit, on a chart as narrow as a phone too.
    [500, stations(80), -90, stations(80).filter((_, i) => i % 3 === 0)],
    [200, stations(40), -90, stations(40).filter((_, i) => i % 4 === 0)],
    // Numbers a step apart are skipped, not turned; codes, which are not, are.
    [300, YEARS, 0, YEARS.filter((_, i) => i % 3 === 0)],
    [190, TENTHS, 0, TENTHS.filter((_, i) => i % 2 === 0)],
    // A blank name is no zero.
    [200, ["", ...YEARS], -90, YEARS.filter((_, i) => i % 2)],
    [300, CODES, -90, CODES],
    // As many of these short ones fit flat.
    [
      500,
      stations(40).map((_, i) => `${i}`),
      0,
      stations(40).flatMap((_, i) => (i % 2 ? [] : [`${i}`])),
    ],
  ])("at %i px", (width, given, turn, written) => {
    const { scene } = build(chart(given), width);
    expect([angle(scene), names(scene)]).toEqual([turn, written]);
  });

  it("stay inside the chart and apart at every size, as laid out the first time", () => {
    const long = ["Customer acquisition cost by region", "Net promoter score", "Churn"];
    const lists = [
      SHOP,
      DEPARTMENTS,
      stations(18),
      Array.from({ length: 12 }, (_, i) => `${long[i % 3]} ${i}`),
    ];
    for (const list of lists)
      for (const place of ["bottom", "top"] as const)
        for (let width = 160; width <= 800; width += width < 440 ? 23 : 60)
          for (const height of [200, 400]) {
            const where = `${list[0]} on the ${place} at ${width} by ${height}`;
            const config = { ...chart(list), x: { place: { side: place }, title: "Kind" } };
            const { model, scene } = build(config, width, height);
            const guide = across(scene);
            const items = guide.items.filter((item): item is TextItem => item.type === "text");
            const labels = items.filter(({ text }) => text !== "Kind");
            const title = items.find(({ text }) => text === "Kind")!;
            const boxes = labels.map((item) => textBox(item, { measure: estimateText }));
            for (const box of boxes) {
              // By half a leading, which holds no ink.
              expect(box.x, where).toBeGreaterThan(-2);
              expect(box.x + box.width, where).toBeLessThan(width + 2);
              if (place === "bottom") expect(box.y + box.height, where).toBeLessThan(title.y);
              else expect(box.y, where).toBeGreaterThan(title.y);
            }
            // Neighbors by what parts them: their boxes flat, their lines turned.
            const turn = labels[0]!.angle;
            // A line of 12 px text, as near as names stand.
            const line = turn ? 13.8 : 15;
            for (let k = 1; k < labels.length; k++) {
              const apart = turn
                ? (labels[k]!.x - labels[k - 1]!.x) * Math.abs(Math.sin((turn * Math.PI) / 180))
                : boxes[k]!.x - (boxes[k - 1]!.x + boxes[k - 1]!.width) + line;
              expect(apart, where).toBeGreaterThanOrEqual(line - 0.01);
            }
            // Left out only where turned ones would meet too.
            if (labels.length < list.length)
              expect(scene.panels[0]!.plot.width / (list.length + 0.2), where).toBeLessThan(line);
            // A second scene moves nothing.
            const again = across(model.scene(estimateText));
            expect([again.edge, again.angle, again.ticks], where).toEqual([
              guide.edge,
              guide.angle,
              guide.ticks,
            ]);
          }
  });

  it("are turned or shortened, never cut at the chart's edge, where few long ones would fit", () => {
    const long = Array.from({ length: 40 }, (_, i) => `Household and garden equipment ${i}`);
    const listed = { guides: [axis({ scale: "x", labels: { gap: 5 } })] };
    const drawn = (height: number, own = {}) => {
      const { scene } = build({ ...chart(long), ...own }, 343, height);
      const items = across(scene).items.filter((item): item is TextItem => item.type === "text");
      const starts = items.map((item) => textBox(item, { measure: estimateText }).x);
      expect(Math.min(...starts)).toBeGreaterThan(0);
      return [items[0]!.angle, items.length];
    };
    // Every second, then too low a chart for turned ones.
    for (const own of [{}, listed]) {
      expect(drawn(260, own)).toEqual([-90, 20]);
      expect(drawn(90, own)).toEqual([0, 3]);
    }
    // Beside such an axis, another whose labels say how they lie does as they say.
    const second = (labels: object) => {
      const top = axis({ scale: "x", place: { side: "top" }, labels });
      const { scene } = build({ ...chart(long), guides: [axis({ scale: "x" }), top] }, 343, 260);
      const { items } = scene.panels[0]!.axes.find(({ side }) => side === "top")!;
      const labelled = items.filter((item): item is TextItem => item.type === "text");
      return [labelled[0]!.angle, labelled.filter(({ text }) => text).length, labelled[0]!.text];
    };
    expect(second({ rotation: 0 })).toEqual([0, 40, long[0]]);
    for (const labels of [{ overlap: "hide" }, { inside: true }])
      expect(second(labels)).toEqual([0, 1, long[0]]);
  });

  it("are no fewer in a wider chart", () => {
    const { model } = build(chart(stations(80)), 160);
    let most = 0;
    for (let width = 160; width <= 900; width += 9) {
      model.setSize(width, 240, 1);
      const written = names(model.scene(estimateText)).length;
      expect(written, `at ${width} px`).toBeGreaterThanOrEqual(most);
      most = written;
    }
    expect(most).toBe(40);
  });

  it("keep their way while a live chart's width moves a little", () => {
    for (const list of [SHOP, DEPARTMENTS]) {
      const { model } = build(chart(list), 800);
      let last: number | undefined;
      const changes: number[] = [];
      // Each width once more after a wider one, as a scroll bar comes and goes.
      for (let width = 800; width > 200; width -= 2)
        for (const w of [width, width + 6]) {
          model.setSize(w, 240, 1);
          const turn = angle(model.scene(estimateText));
          if (last !== undefined && turn !== last) changes.push(turn);
          last = turn;
        }
      expect(changes).toEqual(list === SHOP ? [-45] : [-90]);
    }
  });

  it("follow a live chart's names back once they fit flatter", () => {
    const { model } = build(chart(stations(24)), 500);
    model.update(chart(SHOP));
    expect(names(model.scene(estimateText))).toEqual(names(build(chart(SHOP), 500).scene));
  });

  it("show what sets them apart where their ends are cut, beside a plot and turned under it", () => {
    const centers = ["East", "West"].map((name) => `Distribution Center ${name} Warehouse`);
    const data = table({ name: [...centers, "Distribution Hub"], v: [3, 2, 1] });
    const beside = (own: object) => {
      const { scene } = build({ marks: [bar(data, { x: "v", y: "name" })], ...own }, 304);
      const left = scene.panels[0]!.axes.find(({ side }) => side === "left")!;
      return left.ticks.map(({ label }) => label);
    };
    for (const own of [{}, { guides: [axis({ scale: "x" }), axis({ scale: "y" })] }]) {
      const under = build({ marks: [bar(data, { x: "name", y: "v" })], ...own }, 180).scene;
      expect(names(under)).toEqual(["Distri…East…", "Distri…West…", "Distribution H…"]);
      expect(beside(own)).toEqual(["Distri…East W…", "Distri…West W…", "Distribution H…"]);
    }
    // In a room narrower than their share, too.
    const narrow = { guides: [axis({ scale: "y", room: 70 })] };
    expect(beside(narrow)).toEqual(["Dist…Eas…", "Dis…Wes…", "Distr…Hub"]);
    // On one line, as those cut at their ends are, which are placed by theirs.
    const halls = Array.from({ length: 8 }, (_, i) => `Distribution center East\nH${i}`);
    const rows = table({ name: halls, v: halls.map((_, i) => i) });
    const { scene } = build({ marks: [bar(rows, { x: "v", y: "name" })] }, 300, 160);
    const left = scene.panels[0]!.axes.find(({ side }) => side === "left")!;
    expect(left.ticks[7]!.label).toBe("Distrib…ast H7");
  });

  it("are chosen together by panels sharing the axis, and leave rows of panels their height", () => {
    const data = table({
      name: [...SHOP, ...SHOP],
      v: Array.from({ length: 10 }, (_, i) => i),
      year: Array.from({ length: 10 }, (_, i) => (i < 5 ? "2025" : "2026")),
    });
    const marks = [bar(data, { x: "name", y: "v" })];
    const beside = build({ marks, facet: facet("year", { columns: 2 }) }, 700).scene;
    expect([0, 1].map((i) => across(beside, i).ticks.map(({ label }) => label))).toEqual([
      across(beside).ticks.map(({ label }) => label),
      across(beside).ticks.map(({ label }) => label),
    ]);
    expect(angle(beside)).toBe(-45);
    // Two rows labeled each: turned names would leave the plots no room.
    const rows = facet("year", { columns: 1 });
    const low = build({ marks, facet: rows, x: { repeat: "all" } }, 300, 170).scene;
    expect(angle(low)).toBe(0);
  });

  it("lie as the axis' own labels ask, in the room it gives them", () => {
    const own = (labels: object) =>
      build({ ...chart(SHOP), guides: [axis({ scale: "x", labels })] }, 300).scene;
    expect(angle(own({ rotation: 0 }))).toBe(0);
    expect(names(own({ overlap: "hide" })).length).toBeLessThan(5);
    // Settings that say nothing of it leave the names as they were.
    expect(names(own({ gap: 12 }))).toEqual(names(build(chart(SHOP), 300).scene));
    const shallow = build({ ...chart(SHOP), x: { room: 50 } }, 420, 160).scene;
    expect([angle(shallow), names(shallow)]).toEqual([0, names(build(chart(SHOP), 420).scene)]);
    const roomed = build({ ...chart(SHOP), x: { room: 64 } }, 300).scene;
    expect([angle(roomed), names(roomed).length]).toEqual([-45, 5]);
    expect(240 - roomed.panels[0]!.plot.height - roomed.panels[0]!.plot.y).toBeLessThan(72);
  });
});
