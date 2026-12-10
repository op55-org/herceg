// Fragments as herceg.web.fragment writes them (python/src/herceg/web.py,
// its markup pinned by python/tests/test_web.py), for the web fragment's
// tests: the chart's payload inline, as JSON in a template, beside the size
// it reserves and what the page says without herceg's script.

import type { ChartSpec } from "../../../packages/herceg/src/spec/spec.ts";
import { PAYLOAD_PROTOCOL } from "../../../packages/herceg/src/web/payload.ts";

/** Python's height of a chart without one. */
const HEIGHT = 320;

/** `text` escaped as Python's `html.escape` escapes it, quotes too unless `quote` is false. */
function escaped(text: string, quote = true): string {
  const markup = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return quote ? markup.replaceAll('"', "&quot;").replaceAll("'", "&#x27;") : markup;
}

/**
 * `value` as Python's `format(value, "g")` writes it: six significant
 * digits. A value exactly halfway (1234.125) rounds up here and to even in
 * Python; no size the proofs write is one.
 */
export function g(value: number): string {
  const [digits, power] = value.toExponential(5).split("e") as [string, string];
  const exponent = Number(power);
  const trimmed = (text: string) => (text.includes(".") ? text.replace(/\.?0+$/, "") : text);
  if (exponent >= -4 && exponent < 6) return trimmed(value.toFixed(5 - exponent));
  const sign = exponent < 0 ? "-" : "+";
  return `${trimmed(digits)}e${sign}${String(Math.abs(exponent)).padStart(2, "0")}`;
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * The markup `herceg.web.fragment(chart, id=id)` writes of a chart whose
 * `to_spec()` gives `spec` and `buffers`: its data in the page, no nonce.
 */
export function fragment(id: string, spec: ChartSpec, buffers: Uint8Array[] = []): string {
  const { width, description } = spec;
  const height = spec.height || HEIGHT;
  const title = typeof spec.title === "object" ? spec.title.text : spec.title;
  const payload = JSON.stringify({
    protocol: PAYLOAD_PROTOCOL,
    kind: "chart",
    spec,
    buffers: buffers.map(base64),
  });
  const named = title ? `: ${title}` : "";
  let fallback = `<p>Chart not loaded yet${escaped(named)}. It needs JavaScript, and herceg.web.assets() once in the page.</p>`;
  if (description) fallback += `<p>${escaped(description)}</p>`;
  const size = `width:${width !== undefined ? `${g(width)}px` : "100%"};height:${g(height)}px`;
  return (
    `<div id="${id}" class="herceg-chart" data-herceg data-herceg-height="${g(height)}"` +
    `${width !== undefined ? ` data-herceg-width="${g(width)}"` : ""}>\n` +
    `<style data-herceg-style>#${id}{${size}}</style>\n` +
    `<div data-herceg-fallback>${fallback}</div>\n` +
    `<template data-herceg-payload>${escaped(payload, false)}</template>\n</div>`
  );
}
