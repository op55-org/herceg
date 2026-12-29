// Static rendering inside an embedded JavaScript engine (no DOM): the Python
// package calls `hercegStatic.svg(specJson, buffers, ...)`, and `pdf`, which
// returns the document as base64, and `omissions`, which writes no output.
// Buffers are base64, or the ids of large ones written to memory `hold` gives.

import { omissions } from "herceg";
import { type FontSource, type Fonts, prepareFonts } from "herceg/fonts";
import { chartError } from "herceg/internal";
import type { PdfExportOptions } from "herceg/pdf";
import {
  type ChartErrorInfo,
  type ChartSpec,
  errorInfo,
  loadSpec,
  type PdfSpec,
  type SvgSettings,
  specToPDF,
  specToSnapshot,
  specToSVG,
} from "herceg/spec";
import { sizedRoot } from "../../packages/herceg/src/image/raster.ts";
import { type RasterSettings, staticRaster } from "../../packages/herceg/src/render/static.ts";
import { cssColor } from "../../packages/herceg/src/scale/css-color.ts";
import { decodeBase64, encodeBase64 } from "./buffers.ts";
import { cutFills } from "./cut-fills.ts";
import { rasterFont } from "./raster-font.ts";

type Sources = (Omit<FontSource, "data"> & { data: string })[];

/**
 * `run`, with what fonts refuse said in Python's words: text they do not
 * cover with its fix, as PDF export refuses it, and other problems with
 * what to supply instead.
 */
function withFonts<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith("fonts do not cover"))
      throw new Error(`fonts: ${message.slice("fonts ".length)}`);
    const problem = message.replace(
      "; match the theme's font or add an explicit fallback family",
      "",
    );
    throw new Error(
      `fonts: ${problem}; supply static OpenType fonts covering the text and matching the theme's font`,
    );
  }
}

/** The font sources Python sends (as base64), and fonts of them refusing in Python's words. */
function fontsOf(options: string): { sources: FontSource[]; fonts: Fonts | undefined } {
  const sources = (JSON.parse(options) as Sources).map((font) => ({
    ...font,
    data: decodeBase64(font.data),
  }));
  const registry = sources.length ? withFonts(() => prepareFonts(sources)) : undefined;
  return {
    sources,
    fonts:
      registry &&
      (Object.create(registry, {
        measure: {
          value: (text: string, font: string) => withFonts(() => registry.measure(text, font)),
        },
      }) as typeof registry),
  };
}

/** What an export returns, as JSON: its output, with what the engine reported drawing it; or a refusal. */
type Exported =
  | { output: string; warnings?: string[] }
  | { info: ChartErrorInfo }
  | { tooLarge: true };

/** A buffer Python sends: as base64, or the id of one it wrote to memory held for it. */
type Sent = string | number;

/** The buffers Python wrote for the next export, by the ids it gave them. */
const held = new Map<number, Uint8Array<ArrayBuffer>>();

/** The bytes of a buffer sent. */
function received(buffer: Sent): Uint8Array<ArrayBuffer> {
  return typeof buffer === "string" ? decodeBase64(buffer) : held.get(buffer)!;
}

/** What V8 throws, as RangeErrors of its own, for something larger than it holds. */
const TOO_LARGE =
  /^(Invalid (string|array) length|Invalid typed array length: \d+|Array buffer allocation failed|(Map|Set) maximum size exceeded)$/;

/** Whether `error`, or what it was made from, says that V8 cannot hold something. */
function isTooLarge(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (error instanceof RangeError && TOO_LARGE.test(error.message)) || isTooLarge(error.cause);
}

/**
 * Runs an export. What herceg refuses (a spec it does not accept, a font it
 * cannot embed) is returned as the `ChartErrorInfo` Python raises as a
 * `ChartError`: thrown, it would reach Python as V8's report, with a line
 * of this bundle's source in it. What the engine reports drawing on
 * (`reportError`: a binding past its budget), which V8 here shows nowhere,
 * comes back with the output, as `warnings`, which Python warns of. Its
 * `buffers` are held no longer.
 */
function exported(buffers: readonly (Sent | Sent[])[], run: () => string): string {
  const page = globalThis as { reportError?: (error: unknown) => void };
  const given = page.reportError;
  const warnings: string[] = [];
  page.reportError = (error) =>
    warnings.push(error instanceof Error ? error.message : String(error));
  const json = (result: Exported) => JSON.stringify(result);
  try {
    const output = run();
    return json(warnings.length > 0 ? { output, warnings } : { output });
  } catch (error) {
    return json(
      isTooLarge(error) ? { tooLarge: true } : { info: errorInfo(chartError(error, "validate")) },
    );
  } finally {
    for (const buffer of buffers.flat()) held.delete(buffer as number);
    if (given) page.reportError = given;
    else delete page.reportError;
  }
}

(globalThis as { hercegStatic?: unknown }).hercegStatic = {
  /** Memory for a buffer of `length` bytes, which Python writes; null where there is none. */
  hold(id: number, length: number): Uint8Array | null {
    try {
      const buffer = new Uint8Array(length);
      held.set(id, buffer);
      return buffer;
    } catch {
      return null;
    }
  },
  /**
   * Standalone SVG; with `report` in its settings, as JSON `{ output,
   * reports }`, what the chart's marks left out beside it, and with
   * `report: "items"`, `items` too, what it drew.
   */
  svg(spec: string, buffers: Sent[], options = "[]", raster = false, settings = "{}"): string {
    return exported(buffers, () => {
      const { sources, fonts } = fontsOf(options);
      const drawn = specToSVG(JSON.parse(spec) as ChartSpec, buffers.map(received), {
        ...(JSON.parse(settings) as SvgSettings),
        ...(fonts && { fonts }),
      });
      if (typeof drawn !== "string") return JSON.stringify(drawn);
      const svg = drawn;
      return raster
        ? JSON.stringify({
            svg,
            fonts: withFonts(() => sources.map((source, i) => encodeBase64(rasterFont(source, i)))),
          })
        : svg;
    });
  },
  /**
   * What an image export draws, as JSON (see Python's `_render.image`): the
   * SVG at the image's pixels, the colors under it as RGBA (alpha 0 to
   * 255), the fonts resvg draws it in, as base64, and with `report` in its
   * settings, what the chart's marks left out. Refusals name `where`.
   */
  image(
    spec: string,
    buffers: Sent[],
    options = "[]",
    settings = "{}",
    where = "to_image",
  ): string {
    return exported(buffers, () => {
      const { sources, fonts } = fontsOf(options);
      const { config } = loadSpec(JSON.parse(spec) as ChartSpec, buffers.map(received));
      const chart = { ...config, width: config.width ?? 640, height: config.height ?? 320 };
      const source = staticRaster(
        where,
        chart,
        JSON.parse(settings) as RasterSettings & { report?: boolean },
        fonts,
        undefined,
        true,
      );
      const [width, height] = source.plan.pixels;
      return JSON.stringify({
        ...(source.report && { reports: [source.report] }),
        svg: sizedRoot(cutFills(source.svg, source.plan), String(width), String(height), true),
        under: (source.under ?? []).map((color) => {
          // Bytes, as Pillow takes them: hsl() and color-mix() give fractions.
          const [r, g, b, a] = cssColor(color)!;
          return [Math.round(r), Math.round(g), Math.round(b), Math.round(a * 255)];
        }),
        fonts: withFonts(() => sources.map((source, i) => encodeBase64(rasterFont(source, i)))),
      });
    });
  },
  /**
   * A snapshot for a page to show and a browser to hydrate, as JSON:
   * `options` hold its size, id prefix, locale, and zone, and its fonts as
   * base64.
   */
  snapshot(spec: string, buffers: Sent[], options = "{}"): string {
    return exported(buffers, () => {
      const { fonts, ...settings } = JSON.parse(options) as {
        fonts?: (Omit<FontSource, "data"> & { data: string })[];
      } & Record<string, unknown>;
      const prepared = fonts?.length
        ? withFonts(() =>
            prepareFonts(fonts.map((font) => ({ ...font, data: decodeBase64(font.data) }))),
          )
        : undefined;
      return JSON.stringify(
        specToSnapshot(JSON.parse(spec) as ChartSpec, buffers.map(received), {
          ...(settings as { idPrefix: string }),
          ...(prepared && { fonts: prepared }),
        }),
      );
    });
  },
  /**
   * What the spec's marks leave out (`omissions`), as JSON: the report an
   * export returns with `report`, without drawing the export.
   */
  omissions(spec: string, buffers: Sent[]): string {
    return exported(buffers, () => {
      const { config } = loadSpec(JSON.parse(spec) as ChartSpec, buffers.map(received));
      return JSON.stringify(omissions(config));
    });
  },
  pdf(spec: string, buffers: Sent[] | Sent[][], options = "{}"): string {
    const supplied = JSON.parse(options) as Omit<PdfExportOptions, "fonts"> & {
      fonts?: (Omit<FontSource, "data"> & { data: string })[];
      report?: boolean;
    };
    const { fonts, fallback, missingGlyph, ...settings } = supplied;
    return exported(buffers, () => {
      const prepared = {
        ...settings,
        ...(fonts?.length && {
          fonts: withFonts(() =>
            prepareFonts(fonts.map((font) => ({ ...font, data: decodeBase64(font.data) }))),
          ),
          ...(fallback && { fallback }),
          ...(missingGlyph !== undefined && { missingGlyph }),
        }),
      };
      const input = JSON.parse(spec) as ChartSpec | ChartSpec[];
      const written = Array.isArray(input)
        ? specToPDF(
            input.map(
              (spec, i): PdfSpec => ({
                spec,
                buffers: (buffers as Sent[][])[i]!.map(received),
              }),
            ),
            prepared,
          )
        : specToPDF({ spec: input, buffers: (buffers as Sent[]).map(received) }, prepared);
      // With `report`, as JSON: the document as base64, and each page's report.
      return written instanceof Uint8Array
        ? encodeBase64(written)
        : JSON.stringify({ output: encodeBase64(written.output), reports: written.reports });
    });
  },
};
