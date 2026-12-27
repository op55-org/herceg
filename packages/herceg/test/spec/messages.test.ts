import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { line } from "../../src/marks/line.ts";
import { MESSAGE_PLACES } from "../../src/options/messages.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { ChartError } from "../../src/spec/errors.ts";
import type { ChartMessages, ChartSpec } from "../../src/spec/spec.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { contractTest } from "../helpers/contracts.ts";

const data = table({ x: [1, 2, 3], y: [2, 4, 3] });
const options = { width: 400, height: 200, marks: [line(data, { x: "x", y: "y" })] };

describe("messages", () => {
  contractTest(
    "messages.forms",
    () => {
      // Rows missing a value, and one drawn.
      const said = (count: number, messages: ChartMessages) => {
        const y = [...Array.from({ length: count }, () => Number.NaN), 1];
        const gaps = table({ x: y.map((_, i) => i), y });
        const marks = [line(gaps, { x: "x", y: "y" })];
        const svg = renderToSVG({ width: 400, height: 200, locale: "pl", messages, marks });
        return /<desc[^>]*>.*?((?:Not drawn|Pominięto): [^<]*?)\.</.exec(svg)![1];
      };
      const rows = { one: "{count} wiersz", few: "{count} wiersze", other: "{count} wierszy" };
      expect(
        [1, 3, 5, 22, 1000].map((count) => said(count, { rows, notDrawn: "Pominięto: {list}." })),
      )
        // "many" (5) is left out, and reads as "other"; numbers are the locale's.
        .toEqual([
          "Pominięto: 1 wiersz missing y",
          "Pominięto: 3 wiersze missing y",
          "Pominięto: 5 wierszy missing y",
          "Pominięto: 22 wiersze missing y",
          "Pominięto: 1000 wierszy missing y",
        ]);
      expect(said(1, {})).toBe("Not drawn: 1 row missing y");
    },
    "are chosen for a count by the locale's own rules, others in English",
  );

  it("write names as they are, braces and all", () => {
    const named = table({ x: ["a", "b"], y: [1, 2], k: ["{max} $& <b>", "{max} $& <b>"] });
    const svg = renderToSVG({
      ...options,
      messages: { seriesSummary: "{max}/{name}/{min}/{last}/{count}" },
      marks: [line(named, { x: "x", y: "y", series: "k" })],
    });
    expect(svg).toContain("2/{max} $&#38; &#60;b&#62;/1/2/2.");
  });

  it.each([
    [{ hdie: "x" }, "messages.hdie", 'no such option; did you mean "hide"?'],
    [{ hide: "weg" }, "messages.hide", "the text lacks {name}; put it where it goes"],
    [
      { hide: "{name} {x}" },
      "messages.hide",
      "the text has {x}, which it is not given; use {name}",
    ],
    [
      { hide: "{name} {größe-1}" },
      "messages.hide",
      "the text has {größe-1}, which it is not given; use {name}",
    ],
    [{ hide: "{name} {" }, "messages.hide", "the text has a brace around no place; remove it"],
    [{ hide: { other: "{name}" } }, "messages.hide", "expected text"],
    [
      { rows: { one: "eine", other: "{count}" } },
      "messages.rows.one",
      "the text lacks {count}; put it where it goes",
    ],
    [
      { rows: { uno: "{count}", other: "{count}" } },
      "messages.rows.uno",
      "no such plural form; use zero, one, two, few, many, other",
    ],
    [
      { rows: { "": "{count}", other: "{count}" } },
      'messages.rows[""]',
      "no such plural form; use zero, one, two, few, many, other",
    ],
    [
      { rows: { one: "{count}" } },
      "messages.rows",
      'no form "other", which counts of no other form take; add it',
    ],
  ])("%j is refused at %s, in options and in a spec", (messages, path, problem) => {
    const refused = (make: () => unknown) => {
      try {
        make();
      } catch (error) {
        return error as ChartError;
      }
      throw new Error("nothing was refused");
    };
    const given = refused(() => renderToSVG({ ...options, messages: messages as ChartMessages }));
    expect([given.path, given.message]).toEqual([path, `renderToSVG ${path}: ${problem}`]);
    const spec = { data: {}, marks: [], messages } as unknown as ChartSpec;
    const read = refused(() => validateSpec(spec));
    expect(read.message).toContain(path);
    // A spec's unknown properties are refused together, in words of their own.
    if (!("hdie" in messages)) expect(read.message).toBe(`${path}: ${problem}`);
  });

  it("are listed in the guide, each with the places of its English", () => {
    const guide = readFileSync(
      new URL("../../../../docs/guide/messages.md", import.meta.url),
      "utf8",
    );
    const listed = Array.from(guide.matchAll(/^\| `(\w+)` \| (.*) \|$/gm), ([, key, english]) => [
      key,
      english!.split("<br>").map((text) => new Set(text.match(/\w+(?=\})/g))),
    ]);
    expect(Object.fromEntries(listed)).toEqual(
      Object.fromEntries(
        Object.entries(MESSAGE_PLACES).map(([key, places]) => [
          key,
          // One text, or two where English writes a count of one otherwise.
          (listed.find(([name]) => name === key)?.[1] as unknown[] | undefined)?.map(
            () => new Set(places.split(" ").filter(Boolean)),
          ),
        ]),
      ),
    );
  });
});
