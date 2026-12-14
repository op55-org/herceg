declare module "plotly.js-dist-min" {
  export * from "plotly.js";
}

declare module "*.css";

declare module "plotly.js-basic-dist-min" {
  export * from "plotly.js";
}

interface ImportMeta {
  /** Set by esbuild for single-kind page loads. Other pages run the entire suite. */
  readonly loadChart?: import("../scenarios/index.ts").ChartType;
}
