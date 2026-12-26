// Tests of the contract tooling (scripts/check-contracts.mjs and its
// modules) on declarations and reports made up here.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkContracts } from "./check-contracts.mjs";
import { auditsOf, checkApi } from "./contracts/api.mjs";
import { checkDeclarations } from "./contracts/declarations.mjs";
import { junitExecutions, readEvidence, vitestExecutions } from "./contracts/evidence.mjs";
import { checkInventory, settingsOfType } from "./contracts/inventory.mjs";
import { checkLabels } from "./contracts/labels.mjs";
import { exportedComponents, uncheckedComponents } from "./contracts/props.mjs";
import { root } from "./contracts/source.mjs";
import { ENGINES, SUITES } from "./contracts/suites.mjs";
import { checkEvidence } from "./contracts/verify.mjs";
import {
  CAPABILITIES_FORMAT,
  capabilityJson,
  capabilityMarkdown,
  capabilityRecords,
} from "./generate-capabilities.mjs";

const inventory = {
  spec: "line",
  typescript: "line",
  python: "Chart.line",
  helper: "line",
  react: "Line",
  vue: "Line",
  svelte: "Line",
};

/** Declarations of two capabilities and one row, with `row` over the row's cells. */
function declarations(row = {}, extra = {}) {
  return {
    capabilities: {
      groups: [
        {
          id: "placement",
          title: "Placement",
          capabilities: ["placement.panel", "legend.colorbar"],
        },
      ],
      capabilities: {
        "placement.panel": {
          title: "Named panel",
          works: "draws there",
          na: null,
          suite: "herceg-unit",
        },
        "legend.colorbar": {
          title: "Colorbar",
          works: "a ramp",
          na: "no color scale",
          suite: "herceg-unit",
        },
      },
    },
    marks: {
      rows: {
        line: {
          title: "line",
          inventory,
          works: ["placement.panel"],
          na: { "legend.colorbar": "no ramp" },
          ...row,
        },
      },
      unlisted: {},
    },
    express: { capabilities: [], recipes: {}, utilities: {} },
    interaction: {
      suites: { cells: "herceg-browser", fixture: "herceg-browser", web: "herceg-browser" },
      placements: ["chart"],
      fixture: [],
      cells: [],
      web: [],
    },
    // The proof of a refusal's alternative (below), declared with its suite.
    behaviors: { contracts: { "line.alone": "herceg-unit" } },
    spec: { cases: [], exports: [] },
    api: {
      about: ["Python spells options in snake_case."],
      audits: { "chart helper": { spelled: { x: { as: "x_axis", reason: "x is a column" } } } },
    },
    defaults: { defaults: [{ contract: "default.line.curve" }] },
    ...extra,
  };
}

const passed = (id, suite = "herceg-unit", engine = "node", file = "a.test.ts") => ({
  id,
  suite,
  engine,
  test: `${file} > [contract:${id}]`,
  status: "passed",
});

const everySuite = Object.keys(SUITES);
const runs = Object.fromEntries(everySuite.map((suite) => [suite, { browsers: ENGINES }]));
const check = (proofs, executions, checked = everySuite) =>
  checkEvidence({ proofs, executions, runs, checked });

test("a complete declaration obliges each cell's proof in its capability's suite", () => {
  const { errors, cells, proofs } = checkDeclarations(declarations());
  assert.deepEqual(errors, []);
  assert.deepEqual(
    cells.map(({ row, capability, state }) => [row, capability, state]),
    [
      ["line", "placement.panel", "works"],
      ["line", "legend.colorbar", "na"],
    ],
  );
  assert.deepEqual(
    proofs.map(({ id, suite }) => [id, suite]),
    [
      ["line.placement.panel", "herceg-unit"],
      ["line.legend.colorbar", "herceg-unit"],
      ["line.alone", "herceg-unit"],
      // A documented default, proved in the spec and in Python.
      ["default.line.curve.spec", "herceg-unit"],
      ["default.line.curve.python", "python"],
    ],
  );
});

test("a refusal needs a ChartError code, a shaped message, and an alternative with proofs", () => {
  const refused = (refusal) =>
    checkDeclarations(
      declarations({ works: [], refused: { "placement.panel": refusal } }),
    ).errors.join("\n");
  const good = {
    error: {
      code: "unsupported",
      path: "panel",
      message: "line panel: not here; draw it in a chart of its own",
    },
    alternative: { text: "A chart of its own.", proofs: ["line.alone"] },
  };
  assert.equal(refused(good), "");
  const { proofs } = checkDeclarations(
    declarations({ works: [], refused: { "placement.panel": good } }),
  );
  assert.ok(proofs.some((proof) => proof.id === "line.alone" && proof.suite === undefined));
  assert.match(
    refused({ ...good, error: { ...good.error, code: "nope" } }),
    /name a ChartError code/,
  );
  assert.match(
    refused({ ...good, error: { ...good.error, message: "line panel cannot" } }),
    /location: problem; correction/,
  );
  assert.match(
    refused({ ...good, alternative: { text: "Something.", proofs: [] } }),
    /needs the proofs/,
  );
  // A refusal's or an absence's proof shows nothing working.
  for (const proof of ["line.placement.panel", "line.legend.colorbar"])
    assert.match(
      refused({ ...good, alternative: { text: "Itself.", proofs: [proof] } }),
      new RegExp(`the alternative's proof ${proof} proves a refusal or an absence`),
    );
});

test("the inventory fails both ways: an undeclared mark, and a declared one that is gone", () => {
  const found = {
    spec: ["line", "bar"],
    typescript: ["line"],
    python: ["Chart.line", "Chart.columns"],
    helper: ["line"],
    react: ["Line"],
    vue: ["Line"],
    svelte: ["Line", "Chart"],
    express: [],
  };
  const declared = declarations();
  declared.marks.unlisted = {
    python: { "Chart.columns": "places panels" },
    svelte: { Chart: "the chart" },
  };
  assert.deepEqual(checkInventory(declared, found), [
    "spec bar: neither a row nor listed in marks.json's unlisted; declare it",
  ]);
  assert.deepEqual(checkInventory(declared, { ...found, spec: ["bar"] }), [
    "spec bar: neither a row nor listed in marks.json's unlisted; declare it",
    "spec line: marks.json names it, but it does not exist; drop it",
  ]);
});

test("evidence fails where a proof is missing, skipped, failed, or proved twice", () => {
  const proofs = [
    { id: "line.placement.panel", suite: "herceg-unit", for: "marks line placement.panel" },
  ];
  assert.deepEqual(check(proofs, [passed("line.placement.panel")]), []);
  assert.deepEqual(check(proofs, []), [
    "line.placement.panel: no test proves it (for marks line placement.panel)",
  ]);
  assert.match(
    check(proofs, [{ ...passed("line.placement.panel"), status: "skipped" }]).join("\n"),
    /line.placement.panel: skipped in herceg-unit/,
  );
  assert.match(
    check(proofs, [
      passed("line.placement.panel"),
      passed("line.placement.panel", "herceg-unit", "node", "b.test.ts"),
    ]).join("\n"),
    /proved by 2 tests/,
  );
  // Two tests of one name, or one test marked twice, run alike.
  assert.deepEqual(
    check(proofs, [passed("line.placement.panel"), passed("line.placement.panel")]),
    [
      "line.placement.panel: proved twice in herceg-unit (node): a.test.ts > [contract:line.placement.panel]",
    ],
  );
});

test("evidence fails where a proof ran in another suite, or not in every browser engine", () => {
  const proofs = [
    { id: "line.render.canvas", suite: "herceg-browser", for: "marks line render.canvas" },
  ];
  const inBrowsers = (engines) =>
    engines.map((engine) => passed("line.render.canvas", "herceg-browser", engine));
  assert.deepEqual(check(proofs, inBrowsers(ENGINES)), []);
  assert.deepEqual(check(proofs, inBrowsers(["chromium", "webkit"])), [
    "line.render.canvas: not passed in firefox (herceg-browser)",
  ]);
  assert.match(
    check(proofs, [passed("line.render.canvas")]).join("\n"),
    /proved in herceg-unit, but its cell needs herceg-browser/,
  );
  // Checking the suite it ran in alone, too.
  const inReact = ENGINES.map((engine) => passed("line.render.canvas", "react", engine));
  assert.deepEqual(check(proofs, inReact, ["react"]), [
    "line.render.canvas: proved in react, but its cell needs herceg-browser (marks line render.canvas)",
  ]);
  // Narrowed engines, for a local run in one browser.
  assert.deepEqual(
    checkEvidence({
      proofs,
      executions: inBrowsers(["chromium"]),
      runs,
      checked: everySuite,
      engines: ["chromium"],
    }),
    [],
  );
});

test("an unproved cell obliges no proof, and fails once a test proves it until it is declared works", () => {
  const declared = declarations({ unproved: ["placement.panel"], works: [] });
  const { errors, cells, proofs } = checkDeclarations(declared);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    cells.map(({ capability, state }) => [capability, state]),
    [
      ["placement.panel", "unproved"],
      ["legend.colorbar", "na"],
    ],
  );
  // The fixture's other proofs aside.
  const of = (errors) => errors.filter((error) => error.startsWith("line.placement.panel"));
  assert.deepEqual(of(check(proofs, [])), []);
  assert.deepEqual(of(check(proofs, [passed("line.placement.panel")])), [
    "line.placement.panel: proved by a.test.ts > [contract:line.placement.panel], but declared unproved (marks line placement.panel); declare it works",
  ]);
  // Declared works, it is obliged again.
  assert.deepEqual(of(check(checkDeclarations(declarations()).proofs, [])), [
    "line.placement.panel: no test proves it (for marks line placement.panel)",
  ]);
  // Declared elsewhere, it is still the cell's to prove.
  const elsewhere = declarations({ unproved: ["placement.panel"], works: [] });
  elsewhere.behaviors.contracts["line.placement.panel"] = "herceg-unit";
  const named = checkDeclarations(elsewhere);
  assert.deepEqual(named.errors, [
    "behaviors.json: names line.placement.panel, which marks line placement.panel declares unproved; declare that cell works instead",
  ]);
  assert.match(
    check(named.proofs, [passed("line.placement.panel")]).join("\n"),
    /line\.placement\.panel: proved by .*, but declared unproved/,
  );
});

test("Vitest's and pytest's reports are read into contract executions", () => {
  const vitest = {
    testResults: [
      {
        name: join(process.cwd(), "packages/herceg/test/x.test.ts"),
        assertionResults: [
          {
            fullName: "x [contract:a.b] case",
            status: "passed",
            meta: { contract: "a.b", engine: "webkit" },
          },
          // A skipped test runs no code, so it records no metadata; its name says its contract.
          { fullName: "x [contract:a.c]", status: "skipped", meta: {} },
          { fullName: "plain test", status: "passed", meta: {} },
        ],
      },
    ],
  };
  assert.deepEqual(
    vitestExecutions(vitest, "herceg-browser").map(({ id, engine, status }) => [
      id,
      engine,
      status,
    ]),
    [
      ["a.b", "webkit", "passed"],
      ["a.c", undefined, "skipped"],
    ],
  );
  const xml = `<testsuites><testsuite>
    <testcase classname="tests.test_x" name="test_a"><properties><property name="contract" value="a.python"/></properties></testcase>
    <testcase classname="tests.test_x" name="test_b[1]"><properties><property name="contract" value="b.python"/></properties><skipped message="no"/></testcase>
    <testcase classname="tests.test_x" name="test_c"><properties><property name="contract" value="c.python"/></properties><failure message="x"/></testcase>
    <testcase classname="tests.test_x" name="test_d"/>
  </testsuite></testsuites>`;
  assert.deepEqual(
    junitExecutions(xml, "python").map(({ id, status, test }) => [id, status, test]),
    [
      ["a.python", "passed", "tests.test_x::test_a"],
      ["b.python", "skipped", "tests.test_x::test_b[1]"],
      ["c.python", "failed", "tests.test_x::test_c"],
    ],
  );
});

/**
 * Writes a run of `suite` in `directory` as scripts/contracts/run.mjs does:
 * the report, and its record (a browser suite's, one per engine it ran).
 */
function writeRun(directory, suite, { engines = [], report = { testResults: [] }, ...fields }) {
  const text = JSON.stringify(report);
  const name = engines.length > 0 ? `${suite}.${engines.join("+")}.json` : `${suite}.json`;
  writeFileSync(join(directory, name), text);
  const reportHash = createHash("sha256").update(text).digest("hex");
  const record = { suite, revision: "abc", sourceHash: "def", browsers: engines, exitCode: 0 };
  Object.assign(record, { report: name, reportHash, ...fields });
  for (const engine of engines.length > 0 ? engines : [undefined])
    writeFileSync(
      join(directory, `${suite}${engine ? `.${engine}` : ""}.run.json`),
      JSON.stringify(engine ? { ...record, engine } : record),
    );
}

test("evidence is a suite's complete run of this source, whose report is the one it wrote", () => {
  const directory = mkdtempSync(join(tmpdir(), "contracts-"));
  const source = { revision: "abc", sourceHash: "def" };
  const read = () => readEvidence(directory, ["react", "herceg-unit"], source).errors;
  assert.deepEqual(read(), [
    "react: no complete run of this source; run npm run test:browser -w @herceg/react",
    "herceg-unit: no complete run of this source; run npm test",
  ]);
  writeRun(directory, "herceg-unit", {});
  const run = (fields) => writeRun(directory, "react", { engines: ENGINES, ...fields });
  run({ reportHash: "other" });
  assert.deepEqual(read(), [
    "react: the report of chromium, firefox, webkit is not the one its run wrote; run npm run test:browser -w @herceg/react again",
  ]);
  run({ exitCode: 1 });
  assert.match(read()[0], /^react: its run of chromium, firefox, webkit ended with exit code 1/);
  // A record copied from another run proves nothing here.
  for (const other of [{ suite: "vue" }, { revision: "abd" }, { sourceHash: "deg" }]) {
    run(other);
    assert.deepEqual(
      read().map((error) => error.slice(0, error.indexOf(":"))),
      ENGINES.map((engine) => `react (${engine})`),
    );
    assert.match(read()[0], /its run record is of another suite, engine, or source/);
  }
  run({});
  assert.deepEqual(read(), []);
  writeRun(directory, "herceg-unit", { exitCode: 1 });
  assert.match(read()[0], /^herceg-unit: its run ended with exit code 1/);
});

test("a browser suite's evidence in each engine is its last run there, alone or with others", () => {
  const directory = mkdtempSync(join(tmpdir(), "contracts-"));
  const source = { revision: "abc", sourceHash: "def" };
  const name = join(process.cwd(), "packages/react/test/x.test.tsx");
  const report = (status, engines) => ({
    testResults: engines.map((engine) => ({
      name,
      assertionResults: [
        { fullName: "[contract:a.b]", status, meta: { contract: "a.b", engine } },
        // No engine: refused by the check, so kept from every run read.
        { fullName: "[contract:a.c]", status: "passed", meta: {} },
      ],
    })),
  });
  const read = () => {
    const { errors, executions, runs } = readEvidence(directory, ["react"], source);
    const ran = executions.map(({ id, engine, status }) => `${id} ${engine} ${status}`);
    return { errors, ran, browsers: runs.react?.browsers };
  };
  // CI's steps: a run of each engine, the second failing.
  writeRun(directory, "react", { engines: ["chromium"], report: report("passed", ["chromium"]) });
  assert.deepEqual(read().browsers, ["chromium"]);
  const failed = { exitCode: 1, report: report("failed", ["firefox"]) };
  writeRun(directory, "react", { engines: ["firefox"], ...failed });
  writeRun(directory, "react", { engines: ["webkit"], report: report("passed", ["webkit"]) });
  assert.deepEqual(read(), {
    errors: [
      "react: its run of firefox ended with exit code 1; every test, setup, and teardown must pass",
    ],
    ran: [
      "a.b chromium passed",
      "a.c undefined passed",
      "a.b firefox failed",
      "a.c undefined passed",
      "a.b webkit passed",
      "a.c undefined passed",
    ],
    browsers: ENGINES,
  });
  // A run of every engine replaces them all; a later run of one replaces that one's alone.
  writeRun(directory, "react", { engines: ENGINES, report: report("passed", ENGINES) });
  writeRun(directory, "react", {
    engines: ["webkit"],
    ...failed,
    report: report("failed", ["webkit"]),
  });
  assert.deepEqual(read(), {
    errors: [
      "react: its run of webkit ended with exit code 1; every test, setup, and teardown must pass",
    ],
    ran: [
      "a.b chromium passed",
      "a.c undefined passed",
      "a.b firefox passed",
      "a.c undefined passed",
      "a.c undefined passed",
      "a.b webkit failed",
      "a.c undefined passed",
    ],
    browsers: ENGINES,
  });
});

test("the docs list each cell's state, each proof's file once, and notes of refusals and reasons", () => {
  const declared = declarations({
    works: [],
    refused: {
      "placement.panel": {
        error: { code: "unsupported", message: "line panel: not here; draw it alone" },
        alternative: { text: "Draw it alone.", proofs: ["line.alone"] },
      },
    },
  });
  declared.capabilities.gpu = {
    about: "Where a GPU draws, in an element <Chart> as `<Chart>`.",
    paths: { points: { title: "Points", when: "100,000 points", proofs: ["gpu.points"] } },
  };
  declared.interaction.cells = ["interaction.zoom-x.chart"];
  const { cells, proofs } = checkDeclarations(declared);
  // An interaction cell is proved by the engine's `<cell>.engine`, whose file its record names.
  const executions = [
    passed("interaction.zoom-x.chart.engine", "herceg-browser", "chromium", "zoom.test.ts"),
    passed("line.placement.panel", "herceg-unit", "node", "placement.test.ts"),
    passed("line.alone", "herceg-unit", "node", "alone.test.ts"),
    passed("gpu.points", "herceg-browser", "chromium", "gpu.test.ts"),
  ];
  const records = capabilityRecords({ declarations: declared, cells, proofs, executions });
  assert.deepEqual(records.marks.line.cells["legend.colorbar"], {
    state: "na",
    reason: "no ramp",
    proofs: ["line.legend.colorbar"],
  });
  assert.deepEqual(records.interaction.cells, ["interaction.zoom-x.chart"]);
  assert.deepEqual(records.marks.line.cells["placement.panel"].alternative.proofs, ["line.alone"]);
  // Each proof's file once, by file; an unrun proof has none.
  assert.deepEqual(records.proofFiles, {
    "../alone.test.ts": ["line.alone"],
    "../gpu.test.ts": ["gpu.points"],
    "../placement.test.ts": ["line.placement.panel"],
    "../zoom.test.ts": ["interaction.zoom-x.chart.engine"],
  });
  // The JSON is the records, one value per line where it fits in 100 columns with its key.
  const json = capabilityJson(records);
  assert.deepEqual(JSON.parse(json), JSON.parse(JSON.stringify(records)));
  assert.match(json, /\n {2}"totals": \{ "works": 0, "unproved": 0, "refused": 1, "na": 1 \},\n/);
  assert.match(
    json,
    /\n {8}"legend\.colorbar": \{\n {10}"state": "na",\n {10}"reason": "no ramp",\n {10}"proofs": \["line\.legend\.colorbar"\]\n {8}\}/,
  );
  const markdown = capabilityMarkdown(records);
  // Cells are marks and note numbers; notes link the files no capability lists.
  assert.match(markdown, /\| line \| ✗1 \| ·2 \|/);
  assert.match(
    markdown,
    /- ✗1 Refused: `line panel: not here; draw it alone`\. Instead: Draw it alone\. \(\[placement\.test\.ts\]\(\.\.\/placement\.test\.ts\), \[alone\.test\.ts\]\(\.\.\/alone\.test\.ts\)\)\n/,
  );
  assert.match(markdown, /- ·2 Not applicable: no ramp\n/);
  // What Markdown would read as HTML is text, but in code spans.
  assert.match(markdown, /an element &lt;Chart> as `<Chart>`/);
  assert.match(
    markdown,
    /\| zoom-x \| ✓ \|\n\nProved in \[zoom\.test\.ts\]\(\.\.\/zoom\.test\.ts\)\./,
  );
  assert.match(
    markdown,
    /\| Points \| 100,000 points \| \[`gpu\.points`\]\(\.\.\/gpu\.test\.ts\) \|/,
  );
  // The API audit is api.json's, linked rather than repeated.
  assert.doesNotMatch(markdown, /## Names across surfaces/);
  assert.match(markdown, /\[test\/contracts\/api\.json\]\(\.\.\/test\/contracts\/api\.json\)/);
  assert.equal(records.api, undefined);
});

/** Settings as the inventory finds them: their options' choices, those of their own settings, and their type's name. */
const held = (options, nested = {}, type = undefined) => ({ options, nested, type });

/** What the inventory finds of a chart of lines, alike on every surface, with `change` over it. */
function surfaces(change = (options) => options) {
  const line = { x: [], curve: ["linear", "step"], color: ["*"], label: [], data: [] };
  const { data, ...factory } = line;
  // HelperOptions: the keywords Python's helper takes for its chart, and their settings.
  const helper = { keywords: { title: [], zoom: ["x", "y"] }, nested: {} };
  const methods = { line: { x: [], curve: ["linear", "step"], color: ["*"], label: [], data: [] } };
  // A line's label: { text, place }, its place { side, offset }, in each surface (Python's hg.Label).
  const label = () => ({
    label: held(
      { text: ["*"], place: [] },
      { place: held({ side: ["end", "start"], offset: [] }) },
    ),
  });
  return change({
    marks: { line },
    factories: { line: factory },
    marksNested: { line: label() },
    factoriesNested: { line: label() },
    chart: {
      spec: { title: [], interaction: [] },
      nested: { interaction: held({ zoom: ["x", "y"] }) },
      typescript: { title: [], interaction: [] },
      typescriptNested: { interaction: held({ zoom: ["x", "y"] }) },
      react: { title: [], interaction: [], onHover: [] },
      svelte: { title: [], interaction: [], onhover: [] },
      vue: { title: [], interaction: [] },
    },
    panel: { spec: { id: [] }, nested: {}, typescript: { id: [] }, typescriptNested: {} },
    inset: { spec: { place: [] }, nested: {}, typescript: { place: [] }, typescriptNested: {} },
    handle: ["getViewport", "setViewport"],
    vueFlags: { Line: { flags: ["dodge"], booleans: ["dodge"] } },
    events: { typescript: ["hover"], react: ["onHover"], svelte: ["onhover"], vue: ["hover"] },
    python: {
      methods,
      panelMethods: structuredClone(methods),
      helpers: {
        line: {
          data: [],
          x: [],
          curve: ["linear", "step"],
          color: ["*"],
          label: [],
          "**HelperOptions": [],
        },
      },
      chart: { title: [], zoom: ["x", "y"] },
      update: { title: [], zoom: ["x", "y"] },
      helper: helper.keywords,
      panel: { id: [] },
      panelClass: { id: [] },
      inset: { id: [], place: [] },
      events: ["on_hover"],
      widget: ["viewport"],
      express: { lineplot: { hue: ["*"], orient: ["x", "y"] }, barplot: { hue: ["*"] } },
      // The chart's options each function making a chart unpacks.
      unpacked: {
        helpers: { line: "HelperOptions" },
        express: { lineplot: "HelperOptions", barplot: "HelperOptions" },
      },
      unpackedTypes: { HelperOptions: helper },
      // Seaborn's functions of the Express functions' names: their keywords, and their keyword dicts' settings.
      seaborn: { keywords: { lineplot: ["hue", "orient"], barplot: ["hue"] }, settings: {} },
      nested: {
        chart: {},
        update: {},
        helper: helper.nested,
        methods: { line: label() },
        panelMethods: { line: label() },
        helpers: { line: label() },
        express: { lineplot: {}, barplot: {} },
        panel: {},
        panelClass: {},
        inset: {},
      },
    },
  });
}

const lines = { rows: { line: { inventory } } };
/** api.json's audits for `surfaces()`: Python spreads the interaction settings. */
const SPREAD = {
  "chart python": { spread: { interaction: { reason: "keywords of their own" } } },
  "chart update": { spread: { interaction: { reason: "keywords of their own" } } },
};
const audited = (audits, options = surfaces()) => checkApi({ audits }, auditsOf(lines, options));

/** `surfaces()` with Python's line keyword `curve` spelled `shape` (the method's, panel's, and helper's). */
const renamed = () =>
  surfaces((options) => {
    const { python } = options;
    for (const keywords of [python.methods.line, python.panelMethods.line, python.helpers.line]) {
      keywords.shape = keywords.curve;
      delete keywords.curve;
    }
    return options;
  });

/**
 * Where `value` differs from the structure `format` (capabilities-format.json)
 * promises: an object whose place it does not list, a field it does not
 * list there or a required one left out, or a choice it does not list. An
 * object whose place's "*" it lists is a map, its entries at that place.
 */
function formatErrors(value, { objects, choices }, place = "", errors = []) {
  const at = (key) => (place === "" ? key : `${place}.${key}`);
  if (Array.isArray(value)) {
    for (const item of value) formatErrors(item, { objects, choices }, `${place}[]`, errors);
    return errors;
  }
  if (value === null || typeof value !== "object") return errors;
  const map = Object.hasOwn(objects, at("*"));
  const fields = objects[place];
  if (!map && !fields) errors.push(`${place}: an object the format does not have`);
  for (const [key, held] of Object.entries(value)) {
    const child = map ? at("*") : at(key);
    if (!map && fields && ![...(fields.required ?? []), ...(fields.optional ?? [])].includes(key))
      errors.push(`${child}: a field the format does not have`);
    if (Object.hasOwn(choices, child) && !choices[child].includes(held))
      errors.push(`${child}: ${JSON.stringify(held)} is not one of its choices`);
    formatErrors(held, { objects, choices }, child, errors);
  }
  for (const key of map ? [] : (fields?.required ?? []))
    if (!Object.hasOwn(value, key)) errors.push(`${at(key)}: required, and missing`);
  return errors;
}

test("the package's capabilities hold the structure their formatVersion promises", () => {
  const read = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
  const format = read("test/contracts/fixtures/capabilities-format.json");
  const published = read("packages/herceg/capabilities.json");
  assert.equal(CAPABILITIES_FORMAT, format.formatVersion);
  assert.equal(published.formatVersion, format.formatVersion);
  assert.deepEqual(formatErrors(published, format), []);
  // A field added, one left out, or a new choice is found, and changes the format.
  const [row] = Object.keys(published.marks);
  const [cell] = Object.keys(published.marks[row].cells);
  const changed = structuredClone(published);
  changed.marks[row].proofs = [];
  delete changed.marks[row].emits;
  changed.marks[row].cells[cell].state = "partly";
  assert.deepEqual(formatErrors(changed, format), [
    `marks.*.cells.*.state: "partly" is not one of its choices`,
    "marks.*.proofs: a field the format does not have",
    "marks.*.emits: required, and missing",
  ]);
});

test("the API audit spells the spec's names as each surface's convention does", () => {
  assert.deepEqual(audited(SPREAD), []);
  // The interaction settings are Python's keywords only where api.json spreads them.
  assert.deepEqual(audited({ "chart update": SPREAD["chart update"] }), [
    'chart python: no interaction for interaction; add it, or list interaction in api.json audits["chart python"].without with the reason',
    'chart python: zoom is not the reference\'s; list it in api.json audits["chart python"].only with the reason',
  ]);
  assert.deepEqual(audited({ ...SPREAD, "chart vue": {}, "panel nowhere": {} }), [
    'api.json audits["panel nowhere"]: no such audit; drop it',
  ]);
});

test("the settings of options both sides type are audited at any depth", () => {
  const dropped = surfaces((options) => {
    for (const methods of [options.python.nested.methods, options.python.nested.helpers])
      delete methods.line.label.nested.place.options.offset;
    options.factoriesNested.line.label.nested.place.options.side = ["end"];
    return options;
  });
  assert.deepEqual(audited(SPREAD, dropped), [
    'mark line typescript label place side: choices ["end"] where side has ["end","start"]; make them one, or give the reason in api.json audits["mark line typescript label place"].choices.side',
    'mark line python label place: no offset for offset; add it, or list offset in api.json audits["mark line python label place"].without with the reason',
    'mark line panel label place: offset is not the reference\'s; list it in api.json audits["mark line panel label place"].only with the reason',
  ]);
  // An option the surface does not take has no settings to audit.
  const without = { "mark line python": { without: { label: "drawn apart" } } };
  const unlabelled = surfaces((options) => {
    const { methods, panelMethods, helpers } = options.python;
    for (const keywords of [methods.line, panelMethods.line, helpers.line]) delete keywords.label;
    return options;
  });
  assert.deepEqual(audited({ ...SPREAD, ...without }, unlabelled), []);
  assert.deepEqual(audited({ ...SPREAD, "mark line python label place": {} }), []);
  assert.deepEqual(audited({ ...SPREAD, "mark line python curve": {} }), [
    'api.json audits["mark line python curve"]: no such audit; drop it',
  ]);
});

test("TypeScript settings keep their aliases' names, read records' values, and intersect at depth", () => {
  const directory = mkdtempSync(join(tmpdir(), "herceg-settings-"));
  const config = join(directory, "tsconfig.json");
  const file = join(directory, "chart.ts");
  const compilerOptions = { strict: true, exactOptionalPropertyTypes: true, noEmit: true };
  writeFileSync(config, JSON.stringify({ compilerOptions, files: ["chart.ts"] }));
  writeFileSync(
    file,
    `export type Ticks = number | { every: number } | { count: number };
export interface Axis { ticks?: Ticks; style?: { color?: string } }
export interface Scale { type?: "linear" | "log" }
type Narrow = { curve?: "linear" | "step"; label?: { place?: "end" | "start" } } & {
  curve?: "linear";
  label?: { place?: "end" };
};
export interface Chart {
  y?: Axis | false;
  scales?: { x?: Scale; readonly [name: string]: Scale | undefined };
  narrow?: Narrow;
}
`,
  );
  const { nested } = settingsOfType(config, file, "Chart");
  assert.equal(nested.y.type, "Axis");
  assert.deepEqual(nested.y.nested.ticks, held({ every: [], count: [] }, {}, "Ticks"));
  assert.equal(nested.y.nested.style.type, undefined);
  assert.deepEqual(nested.scales, {
    ...held({ type: ["linear", "log"] }, {}, "Scale"),
    keyed: true,
  });
  assert.deepEqual(nested.narrow.options.curve, ["linear"]);
  assert.deepEqual(nested.narrow.nested.label.options, { place: ["end"] });
});

test("every component an adapter exports has a compile-time check of its props", () => {
  const entries = {
    "src/index.ts":
      'export { Line, type LineProps } from "./marks.ts";\nexport const Chart = make();',
    "src/layout.ts": "export const Panel = placed();\nexport function rows() {}",
  };
  assert.deepEqual(exportedComponents(entries["src/index.ts"]), ["Chart", "Line"]);
  const checks = `import type { Chart, Line as L } from "../src/index.ts";
import type { Panel } from "../src/marks.ts";
true satisfies Takes<PropsOf<typeof L>, X>;
true satisfies Takes<PropsOf<Chart>, X>;
true satisfies Takes<PropsOf<typeof Panel>, X>;`;
  assert.deepEqual(uncheckedComponents("test/props.ts", checks, entries), [
    "test/props.ts: no check of Chart from src/index.ts; import it from there and compare its props as `typeof Chart`",
    "test/props.ts: no check of Panel from src/layout.ts; import it from there and compare its props as `typeof Panel`",
  ]);
});

test("a keyword Express functions share takes the choices the core's marks take for it, in each", () => {
  const seaborn = surfaces((options) => {
    options.python.express.barplot.orient = ["h", "v", "x", "y"];
    options.python.seaborn.keywords.barplot.push("orient");
    return options;
  });
  const error = (fn) =>
    `express ${fn} orient: choices ["h","v","x","y"] where orient has ["x","y"]; make them one, or give the reason in api.json audits["express ${fn}"].choices.orient`;
  // The core's line takes orient too, in every surface.
  seaborn.python.methods.line.orient = ["x", "y"];
  seaborn.python.panelMethods.line.orient = ["x", "y"];
  seaborn.python.helpers.line.orient = ["x", "y"];
  seaborn.marks.line.orient = ["x", "y"];
  seaborn.factories.line.orient = ["x", "y"];
  assert.deepEqual(audited(SPREAD, seaborn), [error("barplot")]);
  const listed = (takes) => ({
    ...SPREAD,
    "express *": { choices: { orient: { takes, reason: "seaborn's spellings" } } },
  });
  assert.deepEqual(audited(listed(["h", "v", "x", "y"]), seaborn), []);
  // The difference holds for the choices listed, not others.
  assert.deepEqual(audited(listed(["h", "v"]), seaborn), [
    'express barplot orient: choices ["h","v","x","y"] where api.json audits["express *"].choices.orient takes ["h","v"]; list them there, or take orient\'s',
  ]);
});

test("a difference fails until api.json gives its reason, and an entry no longer needed fails", () => {
  assert.deepEqual(audited(SPREAD, renamed()), [
    'mark line python: no curve for curve; add it, or list curve in api.json audits["mark line python"].without with the reason',
    'mark line python: shape is not the reference\'s; list it in api.json audits["mark line python"].only with the reason',
  ]);
  const spelled = (entry) => ({ ...SPREAD, "mark line python": { spelled: { curve: entry } } });
  assert.deepEqual(audited(spelled({ as: "shape", reason: "Python's word" }), renamed()), []);
  assert.deepEqual(audited(spelled({ as: "shape" }), renamed()), [
    'api.json audits["mark line python"].spelled.curve: give the reason',
  ]);
  assert.deepEqual(audited(spelled({ as: "shape", reason: "Python's word" })), [
    'mark line python: no shape for curve; add it, or list curve in api.json audits["mark line python"].without with the reason',
    'mark line python: curve is not the reference\'s; list it in api.json audits["mark line python"].only with the reason',
  ]);
  assert.deepEqual(
    audited({ ...SPREAD, "mark line python": { without: { dash: "none" }, only: { x: "own" } } }),
    [
      'api.json audits["mark line python"].without.dash: no such option; drop it',
      'api.json audits["mark line python"].only.x: not the surface\'s own; drop it',
    ],
  );
});

test("string choices agree where the reference names them, and anything goes where it takes any string", () => {
  // Python's line takes any string for its curve and one color, wherever it takes them.
  const loose = surfaces((options) => {
    const { python } = options;
    for (const keywords of [python.methods.line, python.panelMethods.line, python.helpers.line])
      Object.assign(keywords, { curve: ["*", "linear", "step"], color: ["red"] });
    return options;
  });
  assert.deepEqual(audited(SPREAD, loose), [
    'mark line python curve: choices ["*","linear","step"] where curve has ["linear","step"]; make them one, or give the reason in api.json audits["mark line python"].choices.curve',
  ]);
  const later = { takes: ["*", "linear", "step"], reason: "Python checks the name later" };
  const listed = { "mark line python": { choices: { curve: later } } };
  assert.deepEqual(audited({ ...SPREAD, ...listed }, loose), []);
  assert.deepEqual(audited({ ...SPREAD, ...listed }), [
    'mark line python curve: the choices agree; drop api.json audits["mark line python"].choices.curve',
  ]);
  // A shared difference of choices is needed only where some mark's choices differ.
  const shared = { "mark * python": { choices: { curve: later } } };
  assert.deepEqual(audited({ ...SPREAD, ...shared }, loose), []);
  assert.deepEqual(audited({ ...SPREAD, ...shared }), [
    'api.json audits["mark * python"].choices.curve: no audit needs it; drop it',
  ]);
});

test("the experimental labels hold the code to experimental.json, on every surface", () => {
  const line = "Experimental: may change.";
  const declared = {
    typescript: { entries: ["pkg/remote"], names: { pkg: ["custom"] }, internal: ["pkg/internal"] },
    python: { line, modules: ["pkg.web"], names: { pkg: ["Coverage"] } },
  };
  // An experimental entry's own names are tagged; one it shares with a stable entry keeps that label.
  const labels = {
    typescript: {
      pkg: {
        custom: { declaration: "custom", tagged: true },
        line: { declaration: "line", tagged: false },
        barCell: { declaration: "barCell", tagged: false },
      },
      "pkg/remote": {
        RemoteGrid: { declaration: "RemoteGrid", tagged: true },
        barCell: { declaration: "barCell", tagged: false },
      },
      "pkg/internal": { chartError: { declaration: "chartError", tagged: false } },
    },
    python: {
      pkg: {
        first: "pkg: charts.",
        names: {
          Coverage: { owner: "pkg._events", first: line },
          line: { owner: "pkg._marks", first: "A line." },
          VERSION: { owner: "pkg", first: null },
        },
      },
      "pkg.web": {
        first: line,
        names: {
          fragment: { owner: "pkg.web", first: line },
          Chart: { owner: "pkg._chart", first: "A chart." },
        },
      },
    },
  };
  assert.deepEqual(checkLabels(declared, labels), []);
  // A tag the list does not hold, in either language, fails.
  const tagged = structuredClone(labels);
  tagged.typescript.pkg.line.tagged = true;
  tagged.typescript.pkg.barCell.tagged = tagged.typescript["pkg/remote"].barCell.tagged = true;
  tagged.python.pkg.names.line.first = line;
  tagged.python["pkg.web"].names.Chart.first = line;
  assert.deepEqual(checkLabels(declared, tagged), [
    'pkg line: tagged @experimental, but experimental.json does not list it; list it in typescript.names["pkg"], or drop the tag',
    'pkg barCell: tagged @experimental, but experimental.json does not list it; list it in typescript.names["pkg"], or drop the tag',
    "pkg/remote barCell: tagged @experimental, but pkg exports it too, where experimental.json does not list it; drop the tag, or list it there",
    `pkg.line: its docstring starts with "${line}", but experimental.json does not list it; list it in python.names["pkg"], or drop the line`,
    `pkg.web.Chart: its docstring starts with "${line}", but experimental.json does not list it; list it in python.names["pkg.web"], or drop the line`,
  ]);
  // A listed name, or an experimental entry's or module's own, without its tag fails.
  const untagged = structuredClone(labels);
  untagged.typescript.pkg.custom.tagged = false;
  untagged.typescript["pkg/remote"].RemoteGrid.tagged = false;
  untagged.python.pkg.names.Coverage.first = "Coverage.";
  untagged.python["pkg.web"].first = "Web pages.";
  untagged.python["pkg.web"].names.fragment.first = "A fragment.";
  assert.deepEqual(checkLabels(declared, untagged), [
    "pkg custom: experimental.json lists it, but its declaration has no @experimental; tag it, or drop it from the list",
    "pkg/remote RemoteGrid: exported by an experimental entry without @experimental; tag its declaration",
    `pkg.Coverage: experimental, but its docstring does not start with "${line}"; start it so`,
    `pkg.web: an experimental module whose docstring does not start with "${line}"; start it so`,
    `pkg.web.fragment: experimental, but its docstring does not start with "${line}"; start it so`,
  ]);
  // What the list names must exist.
  const gone = structuredClone(labels);
  delete gone.typescript.pkg.custom;
  delete gone.python["pkg.web"];
  assert.deepEqual(checkLabels(declared, gone), [
    "pkg custom: experimental.json lists it, but pkg does not export it; drop it",
    "experimental.json pkg.web: no such public module; drop it",
  ]);
});

test("the tree's declarations, inventory, and labels pass the check", () => {
  assert.deepEqual(checkContracts({ declarationsOnly: true }).errors, []);
});
