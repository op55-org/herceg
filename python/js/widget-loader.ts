// What a notebook widget sends the browser: its module (widget.ts), compressed
// to half its size, and this, which unpacks it and imports it from a blob URL,
// as anywidget imports this one.

import { decode, gunzip } from "./inflate.ts";

/** The module, gzip in base64 (build.mjs). */
declare const MODULE: string;

const url = URL.createObjectURL(new Blob([gunzip(decode(MODULE))], { type: "text/javascript" }));
const widget = (await import(url)) as typeof import("./widget.ts");
URL.revokeObjectURL(url);

export default widget.default;
