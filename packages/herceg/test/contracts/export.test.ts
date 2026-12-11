// Proofs of the matrix's PDF export (test/contracts/), one per row: the
// document passes qpdf's check, MuPDF draws its page with the mark's
// colors at every place inside its plots the mark draws at, and its marks'
// text in its boxes (drawn.ts); and its text, as MuPDF reads it, is the
// text the SVG export writes, the marks' in their boxes. SVG and PNG are
// proved in the browser (test/browser/contracts/export.test.ts), which
// draws them.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect } from "vitest";
import { renderToPDF } from "../../src/pdf.ts";
import { measurePdfText } from "../../src/render/pdf-fonts.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { contractTest } from "../helpers/contracts.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { expectDrawn, textBoxesIn } from "./drawn.ts";
import {
  build,
  cellsOf,
  configOf,
  expectRefused,
  loadedOf,
  markOf,
  type Region,
} from "./matrix.ts";

checkOmissionParity();

// Each run's PDFs and their pages drawn at 288 dpi, about 240 MB, removed after it.
const directory = mkdtempSync(join(tmpdir(), "herceg-contracts-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const decodeEntities = (text: string) =>
  text.replace(/&(\w+|#x?[\da-f]+);/gi, (_, name: string) =>
    name.startsWith("#")
      ? String.fromCodePoint(Number(name.startsWith("#x") ? `0x${name.slice(2)}` : name.slice(1)))
      : ENTITIES[name]!,
  );

/** MuPDF's lines of text on a PDF's page (text reaching past it too), with their boxes in CSS pixels. */
function pdfLines(file: string): { text: string; box: Region }[] {
  const xml = execFileSync("mutool", [
    "draw",
    "-q",
    "-F",
    "stext",
    "-O",
    "clip=no",
    "-o",
    "-",
    file,
  ]).toString();
  const scale = 600 / Number(/<page [^>]*width="([\d.]+)"/.exec(xml)![1]);
  return [...xml.matchAll(/<line bbox="([^"]+)"([^>]*)>([\s\S]*?)<\/line>/g)].map(
    ([, bbox, attributes, inner]) => {
      const [x0, y0, x1, y1] = bbox!.split(" ").map((v) => Number(v) * scale);
      // MuPDF 1.25 and later write a line's text; earlier ones (Ubuntu 24.04's) only its characters.
      const text =
        /\btext="([^"]*)"/.exec(attributes!)?.[1] ??
        [...inner!.matchAll(/<char\b[^>]*?\bc="([^"]*)"/g)].map(([, c]) => c).join("");
      return {
        text: decodeEntities(text),
        box: { x: x0!, y: y0!, width: x1! - x0!, height: y1! - y0! },
      };
    },
  );
}

/** The texts of an SVG document's text elements, in order. */
const svgTexts = (svg: string) =>
  [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)]
    .map(([, inner]) => decodeEntities(inner!.replace(/<[^>]*>/g, "")).trim())
    .filter(Boolean);

/** The RGB pixels of a PPM (P6) image. */
function readPpm(bytes: Buffer): { width: number; height: number; pixels: Uint8Array } {
  const header = bytes
    .subarray(0, 64)
    .toString("latin1")
    .match(/^P6\s+(\d+)\s+(\d+)\s+(\d+)\s/);
  if (!header) throw new Error("mutool wrote no PPM image");
  const [whole, width, height] = header;
  return { width: Number(width), height: Number(height), pixels: bytes.subarray(whole!.length) };
}

describe("export.items", () => {
  for (const cell of cellsOf("export.items"))
    contractTest(`${cell.row}.export.items`, () => {
      const spec = { marks: [markOf(cell.row)] };
      const { config } = loadedOf(spec);
      const options = { ...config, width: 600, height: 400 };
      const list = () => renderToSVG(options, { report: "items" });
      if (cell.state === "refused") return expectRefused(list, cell);
      const { output, items, unlisted } = list();
      expect(output.startsWith("<svg")).toBe(true);
      if (cell.state === "na") {
        expect(items).toEqual([]);
        const type = options.marks[0]!.spec.type;
        expect(unlisted).toEqual(
          ["rule", "region", "text"].includes(type)
            ? []
            : [{ panel: "", mark: 0, type, reason: "unsupported-mark" }],
        );
        return;
      }
      expect(unlisted).toEqual([]);
      expect(items.length, "items listed").toBeGreaterThan(0);
      const mark = options.marks[0]!;
      const nodes = (mark as { nodes?: { length: number } }).nodes;
      const lengths = { data: mark.table!.length, nodes: nodes?.length ?? 0 };
      for (const item of items) {
        expect(item).toMatchObject({ mark: 0, panel: "" });
        expect(item.key, "a click's item key").toMatch(/^\[0,/);
        const length = lengths[item.rowTable];
        expect(
          item.rows.every((row, i) => row < length && (i === 0 || row > item.rows[i - 1]!)),
        ).toBe(true);
        if (item.row !== undefined) expect(item.rows).toContain(item.row);
        const { x, y, width, height } = item.box;
        expect(
          x >= 0 && y >= 0 && x + width <= 600 && y + height <= 400,
          "boxed in the chart",
        ).toBe(true);
      }
    });
});

describe("export.titles", () => {
  /** Every titled target in `svg`: a path, circle, or group (its paths, some in viewports cutting them), with its title. */
  const targets = (svg: string) =>
    svg.match(
      /<(path|circle|g)\b[^>]*pointer-events="all"><title>[^<]*<\/title>(?:<path [^>]*\/>|<svg [^>]*>|<\/svg>)*<\/\1>/g,
    ) ?? [];
  for (const cell of cellsOf("export.titles"))
    contractTest(`${cell.row}.export.titles`, () => {
      const { config } = loadedOf({ marks: [markOf(cell.row)] });
      const options = { ...config, width: 600, height: 400 };
      const titled = () => renderToSVG(options, { tooltip: "title", idPrefix: "t" });
      if (cell.state === "refused") return expectRefused(titled, cell);
      const svg = titled();
      const found = targets(svg);
      // Each title is on a target of its own, and without them the export is as it is untitled.
      expect(svg.match(/<title>/g)?.length ?? 0).toBe(found.length);
      if (cell.state === "works") expect(found.length, "titled items").toBeGreaterThan(0);
      else expect(found).toEqual([]);
      expect(found.reduce((out, target) => out.replace(target, ""), svg)).toBe(
        renderToSVG(options, { idPrefix: "t" }),
      );
    });
});

describe("export.pdf", () => {
  for (const cell of cellsOf("export.pdf"))
    contractTest(`${cell.row}.export.pdf`, () => {
      const spec = { marks: [markOf(cell.row)] };
      const options = { ...configOf(spec), width: 600, height: 400 };
      if (cell.state === "refused") return expectRefused(() => renderToPDF(options), cell);
      if (cell.state !== "works") throw new Error(`export.pdf is never ${cell.state}`);
      const file = join(directory, `${cell.row}.pdf`);
      writeFileSync(file, renderToPDF(options));
      // qpdf exits with an error for a malformed document.
      execFileSync("qpdf", ["--check", file], { stdio: "pipe" });
      const image = join(directory, `${cell.row}.ppm`);
      execFileSync("mutool", ["draw", "-q", "-r", "288", "-F", "ppm", "-o", image, file], {
        stdio: "pipe",
      });
      const { width, pixels } = readPpm(readFileSync(image));
      // Laid out as the PDF is, with its fonts' widths.
      const { scene } = build(spec, measurePdfText);
      expectDrawn(scene, pixels, { width, scale: width / 600, channels: 3 }, measurePdfText);
      // The text the SVG export of that layout writes, which MuPDF reads in its lines.
      const lines = pdfLines(file);
      const unread = lines.map(({ text }) => text.trim());
      const missing = svgTexts(renderToSVG(options, { measureText: measurePdfText })).filter(
        (text) => {
          const at = unread.findIndex((line) => line.includes(text));
          if (at >= 0) unread[at] = unread[at]!.replace(text, "");
          return at < 0;
        },
      );
      expect(missing, "texts the PDF leaves out").toEqual([]);
      // The marks' text, each where its box is.
      const boxes = textBoxesIn(scene, measurePdfText);
      const near = (a: Region, b: Region) =>
        a.x < b.x + b.width + 4 &&
        b.x < a.x + a.width + 4 &&
        a.y < b.y + b.height + 4 &&
        b.y < a.y + a.height + 4;
      const misplaced = boxes.filter(
        (box) =>
          !lines.some(
            (line) => line.text.includes(box.text.split("\n")[0]!.trim()) && near(line.box, box),
          ),
      );
      expect(
        misplaced.map(({ key, text }) => `${key} "${text}"`),
        "texts away from their places",
      ).toEqual([]);
    });
});
