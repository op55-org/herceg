// The start of the script in every chart's HTML: `hercegPython`, which holds
// the engine's code as the HTML carries it (packs of modules, gzip in base64;
// see build.mjs) and runs what a chart needs of it. Everything is
// synchronous, so a page's charts are drawn before its load event. Charts on
// one page share the first one's, whatever version of herceg wrote them, so
// what it offers must stay as it is; modules are named by a hash of their
// content, so each version draws with its own.

import type { ChartSpec } from "herceg/spec";
import type { FamilyModules } from "../../packages/herceg/src/web/families.ts";
import { gunzip } from "./inflate.ts";
import type { render } from "./page.ts";

type Module = { exports: object };
type Define = (require: (name: string) => object, exports: object, module: Module) => void;

/** A column's bytes in base64, compressed before that where it says so. */
type Column = string | { gzip: string };

const page = window as { hercegPython?: ReturnType<typeof runtime> };
page.hercegPython ??= runtime(document.currentScript?.nonce);

/** Base64's bytes, which browsers without `fromBase64` (Chrome before 140, say) read by character. */
function decode(text: string): Uint8Array<ArrayBuffer> {
  const { fromBase64 } = Uint8Array as unknown as {
    fromBase64?: (text: string) => Uint8Array<ArrayBuffer>;
  };
  if (fromBase64) return fromBase64.call(Uint8Array, text);
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < out.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function runtime(nonce: string | undefined) {
  /** The packs given, each once, and whether it is unpacked: the first a chart needs come first. */
  const packs = new Map<string, boolean>();
  const defined: Record<string, Define> = {};
  const modules: Record<string, Module> = {};
  const unpack = (pack: string) => {
    packs.set(pack, true);
    const script = document.createElement("script");
    if (nonce) script.nonce = nonce;
    script.textContent = new TextDecoder().decode(gunzip(decode(pack)));
    document.head.append(script);
    script.remove();
  };
  const require = (name: string): object => {
    let module = modules[name];
    if (!module) {
      for (const [pack, unpacked] of packs) {
        if (defined[name]) break;
        if (!unpacked) unpack(pack);
      }
      const define = defined[name];
      if (!define)
        throw new Error("herceg's code did not run (the page's Content Security Policy?)");
      module = modules[name] = { exports: {} };
      define(require, module.exports, module);
    }
    return module.exports;
  };
  return {
    /** What a pack's script calls. */
    define(definitions: Record<string, Define>) {
      Object.assign(defined, definitions);
    },
    add(...given: string[]) {
      for (const pack of given) if (!packs.has(pack)) packs.set(pack, false);
    },
    /**
     * Draws a chart with the engine whose page module (page.ts) is `entry`,
     * and returns it, or undefined where it says that it cannot.
     */
    render(entry: string, element: HTMLElement, spec: ChartSpec, buffers: Column[]) {
      try {
        const engine = require(entry) as { render: typeof render };
        const columns = buffers.map((column) =>
          typeof column === "string" ? decode(column) : gunzip(decode(column.gzip)),
        );
        const family = ((name: string) => require(`${entry}/${name}`)) as FamilyModules;
        return engine.render(element, spec, columns, family);
      } catch (error) {
        element.textContent = `This chart could not load: ${(error as Error).message}`;
        console.error(error);
        return undefined;
      }
    },
  };
}
