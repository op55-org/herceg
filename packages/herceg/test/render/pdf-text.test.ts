import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { EMBED_FONTS } from "../../src/fonts/prepared.ts";
import { parseSfnt } from "../../src/fonts/sfnt.ts";
import { type FontOptions, type FontSource, prepareFonts } from "../../src/fonts.ts";
import type { PdfFontResolver } from "../../src/render/pdf-font-embed.ts";
import { subsetTrueType } from "../../src/render/pdf-font-subset.ts";

const data = new Uint8Array(
  readFileSync(new URL("../fixtures/pdf-fonts/sans.ttf", import.meta.url)),
);
const source = parseSfnt(data);
function face(family: string, text: string): FontSource {
  return {
    family,
    data: subsetTrueType(
      source,
      new Map(Array.from(text, (char, i) => [char.codePointAt(0)!, source.glyph(65 + (i % 2))])),
    ).data,
  };
}

/** One export's embedding of fonts prepared from `sources`. */
const embedder = (sources: readonly FontSource[], options?: FontOptions): PdfFontResolver =>
  prepareFonts(sources)[EMBED_FONTS](options);

describe.each(["native", "fallback"] as const)("PDF clusters with %s segmentation", (mode) => {
  function resolver(fonts: FontSource[], missingGlyph?: string): PdfFontResolver {
    if (mode === "fallback") vi.stubGlobal("Intl", undefined);
    try {
      return embedder(fonts, {
        fallback: fonts.slice(1).map((font) => font.family),
        ...(missingGlyph === undefined ? {} : { missingGlyph }),
      });
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it.each(["ﾞ", "ﾟ"])("keeps halfwidth kana and %s in one covering face", (mark) => {
    const cluster = `ｶ${mark}`;
    for (const missingGlyph of [undefined, "?"]) {
      const fonts = resolver(
        [face("Primary", "ｶ?"), face("Fallback", `${cluster}?`)],
        missingGlyph,
      );
      const { runs } = fonts.resolve(`${cluster}ｶ`, "Primary", false);
      expect(runs.map((run) => run.face.parsed.source.family)).toEqual(["Fallback", "Primary"]);
      expect(runs[0]!.glyphs.map((glyph) => glyph.source)).toEqual(["ｶ", mark]);
      expect(runs[0]!.face.encode(runs[0]!.glyphs)).toBe("<00010002>");
      expect(runs[0]!.face.cidGlyphs.get(1)).not.toBe(runs[0]!.face.cidGlyphs.get(2));
    }
  });

  it.each(["ﾞ", "ﾟ"])(
    "refuses split coverage or replaces the entire kana cluster with %s",
    (mark) => {
      const faces = [face("Primary", "ｶ?"), face("Fallback", `${mark}?`)];
      const fonts = resolver(faces);
      expect(() => fonts.resolve(`ｶ${mark}`, "Primary", false)).toThrow(/do not cover.*fallback/);
      const replaced = resolver(faces, "?").resolve(`ｶ${mark}ｶ`, "Primary", false);
      expect(replaced.runs).toHaveLength(1);
      expect(replaced.runs[0]!.glyphs.map((glyph) => glyph.source)).toEqual(["?", "ｶ"]);
      expect(() => resolver(faces, mark)).toThrow(/standalone scalar/);
    },
  );

  it("composes accents atomically and refuses unpositioned marks before replacement", () => {
    const fonts = resolver([face("Primary", "e?"), face("Fallback", "éé?")], "?");
    const { runs } = fonts.resolve("ée", "Primary", false);
    expect(runs.map((run) => run.face.parsed.source.family)).toEqual(["Fallback", "Primary"]);
    expect(runs[0]!.glyphs.map((glyph) => glyph.source)).toEqual(["é"]);
    for (const text of ["x́", "1\u20e3", "a\u1ab0"])
      expect(() => fonts.resolve(text, "Primary", false)).toThrow(/cannot position combining/);
  });
});

describe("PDF simple-text admission", () => {
  it.each([
    "AZéĀʰ",
    "αΩϿ",
    "Аяӿ",
    "Աֆ֏",
    "ႠაᲐ",
    "一雪龿𠀀",
    "あゔゝ",
    "アヿㇰ𛀀",
    "가힣",
    "A·B",
    "ä",
    "ᾶ",
    "ガ",
    "ｶﾞﾊﾟｰ",
    "012９①²Ⅳ",
    " €→∑⌀␀⑳─▉◆★✓⟿⤀⬛⸀",
    "、。〿㆐㌀﹐！￦",
    "𝌀𝟿🀀🌀😀🯀",
  ])("admits covered simple text %s", (text) => {
    const fonts = embedder([face("Fixture", text + text.normalize("NFC"))]);
    expect(fonts.resolve(text, "Fixture", false).width).toBeGreaterThan(0);
  });

  // Controls, format characters, joining and unassigned scripts, Jamo, surrogates,
  // private use, variation selectors, and what ligates or needs vertical layout.
  it.each([
    0x0000, 0x00ad, 0x0378, 0x0640, 0x0966, 0x1100, 0x200d, 0x202e, 0x2060, 0x02e5, 0x3031, 0xd7a4,
    0xd800, 0xe000, 0xfe00, 0xfeff, 0xffa0, 0xffff, 0x10940, 0x13430, 0x1f3fb, 0xe0100, 0x10ffff,
  ])("refuses U+%s before covered/uncovered input can be replaced", (code) => {
    const text = String.fromCodePoint(code);
    const name = `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
    for (const font of [{ family: "Fixture", data }, face("Fixture", `${text}?`)]) {
      for (const missingGlyph of [undefined, "?"]) {
        const fonts = embedder([font], { ...(missingGlyph === undefined ? {} : { missingGlyph }) });
        expect(() => fonts.resolve(`A${text}B`, "Fixture", false)).toThrow(name);
        expect(() => fonts.resolve(text, "Unknown", false)).toThrow(name);
      }
      expect(() => embedder([font], { missingGlyph: text })).toThrow(name);
    }
  });

  it("allows replacement for uncovered admitted text", () => {
    const fonts = embedder([{ family: "Fixture", data }], { missingGlyph: "?" });
    for (const text of ["Ա", "ა", "雪", "あ", "ア", "가", "😀"])
      expect(fonts.resolve(text, "Fixture", false).runs[0]!.glyphs[0]!.source).toBe("?");
  });
});
