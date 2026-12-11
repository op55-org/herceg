// What remote grids export with, loaded as an export starts: a record
// grid's reader (remote-export.ts) and a pivot's (remote-pivot-export.ts).
// Both models load this one module. A bundler makes a chunk of each module
// a lazy import names, even where the importing code is shaken out, and
// splits what an app loads first around what those chunks share with it;
// with one chunk, an app of either kind loads what it would alone.

export { readRemote } from "./remote-export.ts";
export { preparePivot, readPivot } from "./remote-pivot-export.ts";
