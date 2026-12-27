// What charts in a page measure text with when no supplied fonts do: each
// document's canvas. Faces that load in a document (the page's own, or any
// chart's supplied fonts) change how its text draws, so they drop its
// measurer and every chart there lays out again.

import { canvasMeasurer, type MeasureText } from "../layout/text.ts";

/**
 * Without a canvas to measure with (some test environments), glyphs are
 * taken to be 0.6 em wide; browsers always measure, so charts do not carry
 * the static estimator's font tables.
 */
export const roughText: MeasureText = (text, font) =>
  text.length * 0.6 * (Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1]) || 12);

const measurers = new WeakMap<Document, MeasureText>();
/** Whom faces that load in each document are told to. */
const listeners = new WeakMap<Document, Set<() => void>>();

/**
 * What charts in `document` measure text with: its canvas, in the fonts the
 * page has loaded. Give it to a static export (`measureText`) for the
 * export to break, fit, and space text as the page's charts do, or measure
 * text laid out beside a chart with it. It keeps the widths it measured
 * until faces load in the document, the page's or supplied fonts'
 * (`fonts`), which make it anew: take it when measuring rather than
 * keeping one. It measures on a new canvas every 1,000 strings, so the old
 * one and what Chrome keeps of its text can go (`canvasMeasurer`).
 */
export function measurer(document: Document): MeasureText {
  let measure = measurers.get(document);
  if (!measure) {
    const canvas = () => document.createElement("canvas").getContext("2d");
    const context = canvas();
    measure = context ? canvasMeasurer(context, canvas) : roughText;
    measurers.set(document, measure);
    // It lasts until the batch of faces the page is loading, or its next, has
    // loaded (`ready`; WebKit sends no `loadingdone`), unless supplied fonts'
    // did first. Some test environments have no font loading API.
    const { fonts } = document;
    const wait = () =>
      fonts.ready.then(() => measurers.get(document) === measure && facesLoaded(document));
    if (fonts?.status === "loading") wait();
    else fonts?.addEventListener("loading", wait, { once: true });
  }
  return measure;
}

/**
 * Calls `changed` whenever faces load in `document` that text measured with
 * its measurer may draw in, those the page loads once a batch of them has;
 * returns what stops it.
 */
export function onFacesLoaded(document: Document, changed: () => void): () => void {
  let own = listeners.get(document);
  if (!own) {
    own = new Set();
    listeners.set(document, own);
  }
  own.add(changed);
  return () => own.delete(changed);
}

/** A face loaded in `document`: text there is measured again, by every chart. */
export function facesLoaded(document: Document): void {
  measurers.delete(document);
  for (const changed of listeners.get(document) ?? []) changed();
}
