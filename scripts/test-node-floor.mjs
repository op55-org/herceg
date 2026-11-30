// The oldest Node the packages declare (engines >=20), which CI runs this
// with: installs the tarballs in $HERCEG_TARBALLS (the four packages, built
// and packed with the workspace's Node) into a fresh project, with npm
// refusing any package whose engines exclude this Node, and runs what the
// packages run in Node: every subpath imported, static SVG and PDF, and a
// server snapshot rendered through React.
import assert from "node:assert/strict";
import { readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { npm, root, run, withTempProject, writeJSON } from "./temp-project.mjs";

const given = process.env.HERCEG_TARBALLS;
assert(given, "HERCEG_TARBALLS: expected the folder the packages were packed into");
const folder = resolve(given);

await withTempProject("node-floor", async (consumer, step) => {
  const packed = readdirSync(folder)
    .filter((file) => file.endsWith(".tgz"))
    .map((file) => {
      const tarball = join(folder, file);
      return {
        tarball,
        manifest: JSON.parse(run("tar", ["-xOf", tarball, "package/package.json"])),
      };
    });
  assert.deepEqual(
    packed.map(({ manifest }) => manifest.name).sort(),
    ["@herceg/react", "@herceg/svelte", "@herceg/vue", "herceg"],
    `${folder}: the four packages`,
  );

  await step(`Install the tarballs on Node ${process.versions.node}, engines strict`, () => {
    const dependencies = {};
    for (const { manifest, tarball } of packed) {
      dependencies[manifest.name] = tarball;
      // Peers at the versions the workspace tests the package with.
      const workspace = createRequire(
        join(root, "packages", manifest.name.replace("@herceg/", ""), "package.json"),
      );
      for (const peer of Object.keys(manifest.peerDependencies ?? {}))
        dependencies[peer] = workspace(`${peer}/package.json`).version;
    }
    writeJSON(join(consumer, "package.json"), { private: true, type: "module", dependencies });
    run(npm, ["install", "--engine-strict", "--no-audit", "--no-fund"], { cwd: consumer });
  });

  await step("Import every Node subpath; render SVG, PDF, and a snapshot through React", () => {
    // Svelte's components are .svelte files, which only a bundler's svelte condition reads.
    const paths = packed
      .filter(({ manifest }) => manifest.name !== "@herceg/svelte")
      .flatMap(({ manifest }) =>
        Object.keys(manifest.exports).map((key) =>
          key === "." ? manifest.name : `${manifest.name}${key.slice(1)}`,
        ),
      );
    writeFileSync(
      join(consumer, "smoke.mjs"),
      `import assert from "node:assert/strict";
for (const path of ${JSON.stringify(paths)}) {
  const module = path.endsWith(".json")
    ? (await import(path, { with: { type: "json" } })).default
    : await import(path);
  assert(Object.keys(module).length > 0, path + ": empty module");
}
const { hydration, line, renderToSnapshot, renderToSVG, table } = await import("herceg");
const marks = [line(table({ x: [1, 2, 3], y: [3, 1, 2] }), { x: "x", y: "y" })];
const chart = { marks, width: 300, height: 150 };
assert(renderToSVG(chart).startsWith("<svg"), "static SVG");
const { renderToPDF } = await import("herceg/pdf");
assert(new TextDecoder().decode(renderToPDF(chart)).startsWith("%PDF-"), "PDF");
// A page rendered on a server: React writes the snapshot's markup, which the browser hydrates.
const { createElement } = await import("react");
const { renderToString } = await import("react-dom/server");
const { Chart } = await import("@herceg/react");
const snapshot = renderToSnapshot({ marks }, { width: 300, height: 150, idPrefix: "floor" });
const page = renderToString(createElement(Chart, { ...chart, initial: hydration(snapshot) }));
assert(page.includes('data-herceg="floor"'), "React's server render of the snapshot");
console.log("  " + ${paths.length} + " subpaths imported on Node " + process.versions.node);
`,
    );
    process.stdout.write(run(process.execPath, ["smoke.mjs"], { cwd: consumer }));
  });
});
