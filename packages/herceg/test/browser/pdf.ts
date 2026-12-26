// What a page of a PDF draws, read from its content stream.

/** A PDF's first content stream, inflated: its bytes as characters. */
export async function pageOf(pdf: Uint8Array): Promise<string> {
  const latin1 = new TextDecoder("latin1");
  const text = latin1.decode(pdf);
  const at = text.indexOf("stream\n") + 7;
  const bytes = pdf.slice(at, text.indexOf("\nendstream", at)) as Uint8Array<ArrayBuffer>;
  const inflated = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return latin1.decode(await new Response(inflated).arrayBuffer());
}

/** The runs of text a page writes, in order. */
export const textsOf = (page: string): string[] =>
  [...page.matchAll(/\((.*)\) Tj/g)].map(([, text]) => text!);

/** Where a page starts each run of `text` it writes upright: the text matrix's origin. */
export function runsOf(page: string, text: string): [number, number][] {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`1 0 0 -1 ([\\d.-]+) ([\\d.-]+) Tm \\(${escaped}\\) Tj`, "g");
  return [...page.matchAll(pattern)].map(([, x, y]) => [Number(x), Number(y)]);
}
