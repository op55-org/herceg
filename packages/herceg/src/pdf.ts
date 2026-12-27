// PDF export, imported as `herceg/pdf`. A separate entry point, so charts
// that never export PDF neither bundle nor (unbundled) load its code.

import type { Chart } from "./dom/handle.ts";
import { checkFonts, EMBED_FONTS } from "./fonts/prepared.ts";
import type { FontOptions, Fonts } from "./fonts/registry.ts";
import type { StaticMember } from "./layout/align.ts";
import { describeChart } from "./model/describe.ts";
import { ChartModel, STATIC_RASTER_RATIO } from "./model/model.ts";
import type { OmissionReport } from "./model/omissions.ts";
import { titleText } from "./model/titles.ts";
import { checkChart, checkOptions, PDF_KEYS } from "./options/check-all.ts";
import { REFUSAL } from "./options/refuse.ts";
import { staticCompilers } from "./render/compilers.ts";
import {
  checkReport,
  EXPORT_FONTS,
  EXPORT_SCENE,
  type ExportsScene,
  type ReportedOutput,
  reportOf,
} from "./render/export-scene.ts";
import { NO_PAGE } from "./render/fallbacks.ts";
import { drawPdfPage } from "./render/pdf.ts";
import { type DocumentInfo, isLanguage, PdfWriter } from "./render/pdf-document.ts";
import { measurePdfText } from "./render/pdf-fonts.ts";
import { type PdfPageOptions, paperPage } from "./render/pdf-paper.ts";
import type { MaybeReported, Reported, StaticOptions, Unreported } from "./render/static.ts";
import { drawInState } from "./render/static-state.ts";
import type { Scene } from "./scene/scene.ts";

export type {
  MarkOmissions,
  Omission,
  OmissionReport,
  OmittedLayer,
} from "./model/omissions.ts";
export type { ReportedOutput } from "./render/export-scene.ts";
export type { PdfPageOptions } from "./render/pdf-paper.ts";

/**
 * Paper, metadata, and fonts shared by every page of a PDF export; with
 * fonts, `fallback` and `missingGlyph` set text the theme's families do not
 * cover.
 */
export interface PdfExportOptions extends PdfPageOptions, FontOptions {
  /** Metadata only; visible chart titles are unchanged. */
  title?: string;
  /** Defaults to the description when exporting one chart. */
  subject?: string;
  /** Defaults to the chart locale for one chart, or en for multiple charts. */
  language?: string;
  /**
   * Fonts from `prepareFonts` (herceg/fonts) to embed, the subsets the pages use;
   * without them, text is set in the standard PDF fonts.
   */
  fonts?: Fonts;
  /** `true` returns `{ output, reports }`: the PDF, and what each page's chart's marks left out. */
  report?: boolean | undefined;
}

/**
 * Vector PDF 1.4 of one chart or a nonempty list, one chart per page.
 * Mounted charts retain their size, zoom, hidden series, and highlighted
 * selection; static options need no DOM, and draw the selections their
 * `rowSelection` stores hold. Fonts are subset once across all pages;
 * heatmaps are images.
 */
export function renderToPDF(
  target: Chart | StaticOptions | readonly (Chart | StaticOptions)[],
  settings?: Unreported<PdfExportOptions>,
): Uint8Array;
export function renderToPDF(
  target: Chart | StaticOptions | readonly (Chart | StaticOptions)[],
  settings: Reported<PdfExportOptions>,
): ReportedOutput<Uint8Array>;
export function renderToPDF(
  target: Chart | StaticOptions | readonly (Chart | StaticOptions)[],
  settings?: MaybeReported<PdfExportOptions>,
): Uint8Array | ReportedOutput<Uint8Array>;
export function renderToPDF(
  target: Chart | StaticOptions | readonly (Chart | StaticOptions)[],
  settings: MaybeReported<PdfExportOptions> = {},
): Uint8Array | ReportedOutput<Uint8Array> {
  const targets: readonly (Chart | StaticOptions)[] = Array.isArray(target)
    ? target
    : [target as Chart | StaticOptions];
  if (!targets.length)
    throw new RangeError("renderToPDF charts: expected at least one chart; supply a nonempty list");
  checkReport("renderToPDF", settings);
  // Native tooltips are pointer targets, which a PDF has none of.
  if ((settings as { tooltip?: unknown }).tooltip !== undefined)
    throw new TypeError(
      'renderToPDF tooltip: a PDF shows no tooltips; export SVG with renderToSVG(chart, { tooltip: "title" }) for them',
    );
  checkOptions("renderToPDF", settings, PDF_KEYS, REFUSAL);
  // The fonts charts measure with, a mounted chart's or the options': one set for the document.
  let fonts = settings.fonts;
  let charts: Fonts | undefined;
  for (const item of targets) {
    const supplied =
      EXPORT_SCENE in item
        ? (item as unknown as ExportsScene)[EXPORT_FONTS]
        : (item as StaticOptions).fonts;
    // Static options are laid out with the document's fonts; a mounted chart
    // was measured with its own, which its page must draw in.
    if (fonts && supplied && fonts !== supplied && EXPORT_SCENE in item)
      throw new TypeError(
        "renderToPDF fonts: a chart measures its text with other fonts; leave fonts out to use the chart's",
      );
    if (!fonts && charts && supplied && charts !== supplied)
      throw new TypeError(
        "renderToPDF fonts: conflicting chart font configurations; supply one fonts option for the whole PDF",
      );
    charts ??= supplied;
  }
  fonts ??= charts;
  checkFonts(fonts, "renderToPDF");
  const { fallback, missingGlyph } = settings;
  if (!fonts && (fallback !== undefined || missingGlyph !== undefined))
    throw new TypeError(
      `renderToPDF ${fallback !== undefined ? "fallback" : "missingGlyph"}: sets text in supplied fonts; give fonts or drop it`,
    );
  const resolver = fonts?.[EMBED_FONTS]({
    ...(fallback && { fallback }),
    ...(missingGlyph !== undefined && { missingGlyph }),
  });
  const writer = new PdfWriter();
  let singleInfo: DocumentInfo | undefined;
  const reports: OmissionReport[] = [];
  /** The language each chart's summary is in. */
  const languages: (string | undefined)[] = [];
  const add = (
    scene: Scene,
    model: ChartModel,
    page = paperPage(scene.width, scene.height, settings, resolver),
    revision = 0,
  ) => {
    if (settings.report) reports.push(reportOf(model, revision));
    const { description, locale, messages } = model.config;
    const title = titleText(model.config.title);
    const summary = describeChart(model);
    // The summary is in English until `messages` give its first sentence.
    const translated = messages?.chartSummary !== undefined || isLanguage("en", locale);
    const info: DocumentInfo = {
      title,
      subject: description,
      language: summary && !translated ? "en" : locale,
      alt: [title, summary].filter(Boolean).join(" "),
    };
    languages.push(info.language);
    writer.add(drawPdfPage(scene, page, locale ?? settings.language), info);
    if (targets.length === 1) singleInfo = info;
  };
  // A page of static options: laid out when its page is written, or at
  // floors first, which `lay` takes.
  const staticPage = (options: StaticOptions) => {
    checkChart("renderToPDF", options, REFUSAL);
    // Validate fitting before laying out a chart with invalid dimensions.
    const page = paperPage(options.width, options.height, settings, resolver);
    const model = new ChartModel(options, NO_PAGE, staticCompilers());
    model.setSize(options.width, options.height, 1, STATIC_RASTER_RATIO);
    // What the bound stores hold now is drawn as a mounted chart draws it.
    options.rowSelection?.highlight(model);
    const measure = resolver?.measure ?? measurePdfText;
    let scene: Scene | undefined;
    const lay = (floors?: readonly number[]) => {
      model.alignFloors = floors;
      scene = drawInState(model, options, () => model.scene(measure, false, NO_PAGE));
      return model.aligned;
    };
    const write = () => {
      if (!scene) lay();
      add(scene!, model, page);
    };
    return { lay, write };
  };
  // Static options naming an alignment group are laid out first, to line
  // up as mounted charts do; each page is let go once written.
  const grouped = new Map<number, ReturnType<typeof staticPage>>();
  const members: StaticMember[] = [];
  targets.forEach((item, k) => {
    const align = !(EXPORT_SCENE in item) && (item as StaticOptions).align;
    if (!align) return;
    const made = staticPage(item as StaticOptions);
    grouped.set(k, made);
    members.push({ align, lay: made.lay });
  });
  members[0]?.align.lineUp(members);
  members.length = 0;
  targets.forEach((item, k) => {
    if (EXPORT_SCENE in item)
      (item as unknown as ExportsScene)[EXPORT_SCENE](
        (scene, model, _measure, revision) => add(scene, model, undefined, revision),
        checkChart,
      );
    else (grouped.get(k) ?? staticPage(item as StaticOptions)).write();
    grouped.delete(k);
  });
  const output = writer.toBytes({
    title: settings.title ?? singleInfo?.title,
    subject: settings.subject ?? singleInfo?.subject,
    language:
      settings.language ??
      (languages.every((language) => isLanguage(languages[0], language)) ? languages[0] : "en"),
  });
  return settings.report ? { output, reports } : output;
}
