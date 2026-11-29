// The stability labels of the public names against experimental.json
// (test/contracts/): `@experimental` in TypeScript doc comments, read with
// TypeScript 7's checker (inventory.mjs opens the projects), and in Svelte
// components' `<!-- @component -->` comments; and the first line of Python
// docstrings, which inventory.py reports.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SymbolFlags } from "typescript/unstable/sync";

/** The npm packages, by name, and their folders under packages/. */
const PACKAGES = {
  herceg: "herceg",
  "@herceg/react": "react",
  "@herceg/vue": "vue",
  "@herceg/svelte": "svelte",
};

/**
 * Svelte components an entry module exports, by name: their files, from
 * `export { default as X } from "./X.svelte"`, or `import X from
 * "./X.svelte"` and `export { X }` (or `X as Y`).
 */
export function componentsOf(file, text = readFileSync(file, "utf8")) {
  const found = new Map();
  const at = (path) => join(dirname(file), path);
  for (const [, name, path] of text.matchAll(
    /export\s*\{\s*default\s+as\s+(\w+)\s*\}\s*from\s*["']([^"']+\.svelte)["']/g,
  ))
    found.set(name, at(path));
  const imported = new Map(
    [...text.matchAll(/import\s+(\w+)\s+from\s*["']([^"']+\.svelte)["']/g)].map(
      ([, name, path]) => [name, at(path)],
    ),
  );
  for (const [, list] of text.matchAll(/export\s*\{([^}]*)\}\s*;/g))
    for (const part of list.split(",")) {
      const [local, exported = local] = part.trim().split(/\s+as\s+/);
      if (imported.has(local)) found.set(exported, imported.get(local));
    }
  return found;
}

/** Whether a Svelte component's doc comment (`<!-- @component ... -->`) tags it experimental. */
function componentTagged(file) {
  const comment = readFileSync(file, "utf8").match(/<!--\s*@component\b([\s\S]*?)-->/);
  return !!comment && /(^|\s)@experimental\b/.test(comment[1]);
}

/**
 * Each JavaScript entry of the npm packages, by import path
 * ("herceg/grid/remote"), with its exports: what identifies each one's
 * declaration (entries exporting one declaration give the same) and
 * whether it is tagged `@experimental`. `projects` are the TypeScript
 * projects open, by package folder.
 */
export function exportLabels(root, projects) {
  const entries = {};
  for (const [name, folder] of Object.entries(PACKAGES)) {
    const { checker, program } = projects[folder];
    const directory = join(root, "packages", folder);
    const { exports } = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
    for (const [subpath, target] of Object.entries(exports)) {
      const built = typeof target === "string" ? target : (target.import ?? target.svelte);
      // The JSON files (the schema, the capabilities) have no names.
      if (!built.endsWith(".js")) continue;
      const base = join(directory, built.replace(/^\.\/dist\//, "src/").replace(/\.js$/, ""));
      const file = [".ts", ".tsx"].map((extension) => base + extension).find(existsSync);
      if (!file) throw new Error(`labels: no source of ${name}'s ${subpath} (${base}.ts)`);
      // TypeScript reads every Svelte component as one wildcard module: they go by their files.
      const components = componentsOf(file);
      const found = {};
      const module = checker.getSymbolAtLocation(program.getSourceFile(file));
      for (const exported of checker.getExportsOfModule(module)) {
        const component = components.get(exported.name);
        if (component) {
          found[exported.name] = { declaration: component, tagged: componentTagged(component) };
          continue;
        }
        const symbol =
          exported.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
        // Every component is Svelte's one wildcard module to TypeScript: one found by no file
        // would share its identity with every other, so it is refused rather than guessed.
        if (symbol.declarations.some(({ path }) => /[\\/]node_modules[\\/]svelte[\\/]/.test(path)))
          throw new Error(
            `labels: ${name}'s ${subpath} exports ${exported.name}, a Svelte component whose file it does not name; export it as export { default as ${exported.name} } from "./${exported.name}.svelte"`,
          );
        found[exported.name] = {
          declaration: `${folder}#${symbol.id}`,
          tagged: checker.getJsDocTagsOfSymbol(symbol).some((tag) => tag.name === "experimental"),
        };
      }
      entries[subpath === "." ? name : `${name}/${subpath.slice(2)}`] = found;
    }
  }
  return entries;
}

/**
 * Errors where the code's labels are not experimental.json's: in
 * TypeScript, an experimental entry's own export (not a declaration a
 * stable entry exports too, which keeps that label) or a listed name
 * without `@experimental`, the tag on any other export, or a listed entry
 * or name that does not exist; in Python, the same of modules and names
 * and their docstrings' first line. `labels` are what exportLabels and
 * inventory.py found.
 */
export function checkLabels({ typescript, python }, labels) {
  const errors = [];
  const entries = labels.typescript;
  for (const entry of [...typescript.entries, ...Object.keys(typescript.names)])
    if (!Object.hasOwn(entries, entry))
      errors.push(`experimental.json ${entry}: no such entry; drop it`);
  // The stable entry first exporting each declaration, which keeps its label in other entries.
  const stable = new Map();
  for (const [entry, exports] of Object.entries(entries)) {
    if (typescript.entries.includes(entry) || typescript.internal.includes(entry)) continue;
    for (const { declaration } of Object.values(exports))
      if (!stable.has(declaration)) stable.set(declaration, entry);
  }
  for (const [entry, exports] of Object.entries(entries)) {
    const listed = typescript.names[entry] ?? [];
    for (const name of listed)
      if (!Object.hasOwn(exports, name))
        errors.push(
          `${entry} ${name}: experimental.json lists it, but ${entry} does not export it; drop it`,
        );
    for (const [name, { declaration, tagged }] of Object.entries(exports)) {
      const shared = stable.get(declaration);
      const owned = typescript.entries.includes(entry) && shared === undefined;
      if (owned && !tagged)
        errors.push(
          `${entry} ${name}: exported by an experimental entry without @experimental; tag its declaration`,
        );
      else if (listed.includes(name) && !tagged)
        errors.push(
          `${entry} ${name}: experimental.json lists it, but its declaration has no @experimental; tag it, or drop it from the list`,
        );
      else if (tagged && !owned && !listed.includes(name))
        errors.push(
          shared !== undefined && shared !== entry
            ? `${entry} ${name}: tagged @experimental, but ${shared} exports it too, where experimental.json does not list it; drop the tag, or list it there`
            : `${entry} ${name}: tagged @experimental, but experimental.json does not list it; list it in typescript.names["${entry}"], or drop the tag`,
        );
    }
  }
  const { line } = python;
  for (const module of [...python.modules, ...Object.keys(python.names)])
    if (!Object.hasOwn(labels.python, module))
      errors.push(`experimental.json ${module}: no such public module; drop it`);
  for (const [module, { first, names }] of Object.entries(labels.python)) {
    const experimental = python.modules.includes(module);
    if (experimental && first !== line)
      errors.push(
        `${module}: an experimental module whose docstring does not start with "${line}"; start it so`,
      );
    if (!experimental && first === line)
      errors.push(
        `${module}: its docstring starts with "${line}", but experimental.json does not list it; list it in python.modules, or drop the line`,
      );
    const listed = python.names[module] ?? [];
    for (const name of listed)
      if (!Object.hasOwn(names, name))
        errors.push(
          `${module}.${name}: experimental.json lists it, but ${module} does not export it; drop it`,
        );
    for (const [name, { owner, first: own }] of Object.entries(names)) {
      const tagged = own === line;
      // Functions and classes it defines; what it takes from a stable module keeps that label.
      const owned =
        experimental && own !== null && (owner === module || owner.startsWith(`${module}.`));
      if ((owned || listed.includes(name)) && !tagged)
        errors.push(
          `${module}.${name}: experimental, but its docstring does not start with "${line}"; start it so`,
        );
      else if (tagged && !owned && !listed.includes(name))
        errors.push(
          `${module}.${name}: its docstring starts with "${line}", but experimental.json does not list it; list it in python.names["${module}"], or drop the line`,
        );
    }
  }
  return errors;
}
