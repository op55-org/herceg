// The version 1 corpus herceg 0.1.0 froze (test/compat/v0.1.0/, written by
// scripts/freeze-compat.mjs), replayed by this release: every spec loads and
// draws, every refusal stays one, the names specs hold still name the same
// things, omission reports count the same rows, and every payload decodes
// and draws (docs/compatibility.md, "How the promise is tested"). What needs
// a pointer and keys replays in test/browser/compat.test.ts.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { specToSVG } from "../../src/from-spec.ts";
import { estimateText } from "../../src/layout/text.ts";
import { type Mark, referenceOf } from "../../src/marks/mark.ts";
import { ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { chartError, errorInfo } from "../../src/spec/errors.ts";
import { type LoadedSpec, loadSpec } from "../../src/spec/load.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";
import { loadPayloadSpec } from "../../src/web/load.ts";
import { decodePayload } from "../../src/web/payload.ts";

const CORPUS = join(import.meta.dirname, "../../../../test/compat/v0.1.0");
// biome-ignore lint/suspicious/noExplicitAny: the corpus' JSON, whose shapes its files' about describe.
const read = (name: string): any => JSON.parse(readFileSync(join(CORPUS, name), "utf8"));

const buffersOf = (encoded: readonly string[] = []) =>
  encoded.map((text) => Uint8Array.from(Buffer.from(text, "base64")));
const base64 = (bytes: Uint8Array) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");

/** A loaded chart's model, drawn once with the compilers a live chart loads as it needs them. */
function drawn(config: LoadedSpec["config"]) {
  const model = new ChartModel(config, undefined, staticCompilers());
  model.setSize(400, 200, 1);
  model.scene(estimateText);
  return model;
}

interface Refusal {
  code: string;
  path?: string;
  stage: "load" | "draw";
}

/** How a spec is refused, and where on its way to a drawing; undefined where it draws. */
function refusalOf(spec: ChartSpec, buffers: Uint8Array[]): Refusal | undefined {
  let stage: Refusal["stage"] = "load";
  try {
    const { config } = loadSpec(spec, buffers);
    stage = "draw";
    drawn(config);
    return undefined;
  } catch (error) {
    const { code, path } = errorInfo(chartError(error, "validate"));
    return { code, ...(path !== undefined && { path }), stage };
  }
}

describe("the corpus of herceg 0.1.0", () => {
  it.each([
    "rows.json",
    "contracts.json",
    "python.json",
    "columns.json",
    "additions.json",
    "slots.json",
    "omissions.json",
  ])("%s: every spec draws, or is refused as it was", (file) => {
    for (const { name, reason, spec, buffers, expect: expected, valid } of read(file).items) {
      // A row whose chart no spec holds (custom) has none.
      if (!spec) continue;
      const refusal = refusalOf(spec, buffersOf(buffers));
      const refused: Refusal | undefined = expected?.refused;
      // A valid spec refused as unsupported may draw in a later release.
      if (!refusal && refused?.code === "unsupported" && valid) continue;
      expect(refusal, name ?? reason).toEqual(refused);
    }
  });

  it.each(read("columns.json").items as { name: string }[])(
    "$name: reads its values from its buffers",
    // biome-ignore lint/suspicious/noExplicitAny: an item of the corpus' JSON.
    ({ spec, buffers, values, shapes = {} }: any) => {
      const [table] = [...loadSpec(spec, buffersOf(buffers)).tables.values()];
      for (const [field, want] of Object.entries(values)) {
        const read = Array.from({ length: table!.length }, (_, row) => table!.value(field, row));
        expect(
          read.map((value) => (Number.isNaN(value) ? null : value)),
          field,
        ).toEqual(want);
      }
      for (const [part, want] of Object.entries(shapes)) {
        const { set } = table!.geometries("shape");
        expect(Array.from(set[part as keyof typeof set] as ArrayLike<number>), part).toEqual(want);
      }
    },
  );

  it.each(read("keys.json").items as { name: string }[])(
    "$name: name the same series, panels, and bands",
    // biome-ignore lint/suspicious/noExplicitAny: an item of the corpus' JSON.
    ({ spec, series, panels, bands }: any) => {
      const { config } = loadSpec(spec);
      const model = drawn(config);
      const marks = config.marks as readonly Mark[];
      if (series)
        expect(model.series().map((s) => [referenceOf("series", s.key, marks), s.label])).toEqual(
          series,
        );
      if (panels) expect(model.panels().map(({ key, label }) => [key, label])).toEqual(panels);
      if (bands) expect(model.panels()[0]!.x.categories).toEqual(bands);
    },
  );

  it.each(read("omissions.json").items as { reason: string }[])(
    "$reason: an export's report says what its marks left out",
    // biome-ignore lint/suspicious/noExplicitAny: an item of the corpus' JSON.
    ({ spec, reports }: any) => {
      expect(specToSVG(spec, [], { report: true }).reports).toMatchObject(
        // biome-ignore lint/suspicious/noExplicitAny: an item of the corpus' JSON.
        reports.map(({ marks }: any) => ({ marks })),
      );
    },
  );

  it.each(read("payloads.json").items as { name: string }[])(
    "$name's payload decodes to its spec and buffers, and draws",
    // biome-ignore lint/suspicious/noExplicitAny: an item of the corpus' JSON.
    async ({ file, spec, buffers }: any) => {
      const bytes = Uint8Array.from(readFileSync(join(CORPUS, file)));
      const { header, buffers: decoded } = decodePayload(bytes);
      expect(header).toMatchObject({ protocol: 1, kind: "chart", spec });
      expect(decoded.map(base64)).toEqual(buffers);
      drawn((await loadPayloadSpec(bytes)).config);
    },
  );
});
