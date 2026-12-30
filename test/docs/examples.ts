// Writes the code blocks of the first pages a newcomer reads as modules in
// tmp/ here, so that what those pages print is what is type checked
// (`npm run typecheck`) and drawn (examples.test.ts):
//
//   node --experimental-strip-types test/docs/examples.ts
//
// A TypeScript block's module starts with the page's first, and a component
// imports the names of it that it uses. A page gives its elements in HTML
// blocks: before its first TypeScript block, and in a block's own section.
// Comments before a block, which a reader does not see, say more:
//
// - `<!-- fragment -->`: the block is not run;
// - `<!-- no chart -->`: it makes no chart, but changes the page's or is what
//   others start from;
// - `<!-- with: ... -->`: code of the application, which it calls.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "../..");
const OUT = join(import.meta.dirname, "tmp");

const PAGES = [
  "README.md",
  "docs/guide/getting-started.md",
  "docs/guide/recipes.md",
  "packages/herceg/README.md",
  "packages/react/README.md",
  "packages/svelte/README.md",
  "packages/vue/README.md",
];

/** Read from top to bottom: each block goes on from all before it, not from the first alone. */
const CONTINUOUS = "docs/guide/getting-started.md";

export interface Example {
  /** Its module, in tmp/. */
  path: string;
  /** The HTML its page gives it. */
  elements: string;
  /** Whether it makes a chart of its own. */
  draws: boolean;
  /** The module of its page's first TypeScript block. */
  start: string | undefined;
}

const PART = /^(#+ .*)$|((?:^<!-- [\s\S]*? -->\n)*)^```(\w+)\n([\s\S]*?)^```$/gm;
const NOTE = /<!-- ([\s\S]*?) -->/g;
const IMPORT = /^import \{([^}]*)\} from "([^"]+)";\n/gm;
const DECLARATION = /^(?:export )?(?:const|let|function) (\w+)/gm;

const listed = (names: string) =>
  names
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
const declared = (code: string) => [...code.matchAll(DECLARATION)].map((match) => match[1]!);

/** Imports of the names a component uses and does not have, of those the page's `start` has. */
function missing(code: string, start: { path: string; code: string }): string {
  const had = new Set(declared(code));
  for (const [, names] of code.matchAll(IMPORT)) for (const name of listed(names!)) had.add(name);
  const lines = [...start.code.matchAll(IMPORT)].map(([, names, from]) => [listed(names!), from]);
  lines.push([declared(start.code), `../${start.path}`]);
  let imports = "";
  for (const [names, from] of lines as [string[], string][]) {
    const used = names.filter((name) => !had.has(name) && new RegExp(`\\b${name}\\b`).test(code));
    if (used.length > 0) imports += `import { ${used.join(", ")} } from "${from}";\n`;
  }
  return imports;
}

/** Writes a page's blocks into a directory of its own, each named by its line and heading. */
function write(page: string): Example[] {
  const markdown = readFileSync(join(ROOT, page), "utf8");
  const directory = page.replace(/\W+/g, "-");
  mkdirSync(join(OUT, directory), { recursive: true });
  const examples: Example[] = [];
  let heading = "";
  let pageElements = "";
  let sectionElements = "";
  let before = "";
  let start: { path: string; code: string } | undefined;
  for (const { 1: title, 2: comments, 3: language, 4: code, index } of markdown.matchAll(PART)) {
    if (title) {
      heading = title.toLowerCase().replace(/\W+/g, "-");
      sectionElements = "";
      continue;
    }
    const notes = [...comments!.matchAll(NOTE)].map((match) => match[1]!);
    if (notes.includes("fragment")) continue;
    if (language === "html") {
      if (start) sectionElements += code;
      else pageElements += code;
    }
    if (!/^(ts|tsx|vue|svelte)$/.test(language!)) continue;
    const given = notes
      .filter((note) => note.startsWith("with: "))
      .map((note) => `${note.slice("with: ".length)}\n`)
      .join("");
    const line = markdown.slice(0, index).split("\n").length;
    const path = `${directory}/${String(line).padStart(4, "0")}${heading}.${language}`;
    let module: string;
    if (language === "ts") {
      // Which charts are the block's own: those made after it begins.
      module = `import { charts } from "../../herceg.ts";\n${before}export const before = charts.length;\n${given}${code}`;
      if (!start) {
        start = { path, code: code! };
        before = code!;
        module = module.replace(/^(?=(?:const|let|function) )/gm, "export ");
      } else if (page === CONTINUOUS) before += `${given}${code}`;
    } else {
      const imports = `${start ? missing(code!, start) : ""}${given}`;
      // A component's code is in its script element.
      module = /<script/.test(code!)
        ? code!.replace(/<script[^>]*>\n/, (tag) => `${tag}${imports}`)
        : `${imports}${code}`;
    }
    writeFileSync(join(OUT, path), module);
    const elements = pageElements + sectionElements;
    examples.push({ path, elements, draws: !notes.includes("no chart"), start: start?.path });
  }
  return examples;
}

export function writeExamples(): void {
  rmSync(OUT, { recursive: true, force: true });
  const examples = PAGES.flatMap(write);
  writeFileSync(join(OUT, "examples.json"), JSON.stringify(examples, null, 2));
}

if (process.argv[1] === import.meta.filename) writeExamples();
