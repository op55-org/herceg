// Conformance fixtures for grid sources, imported as
// `herceg/grid/conformance`: what a server answering remote grids must
// answer, and a checker for its tests. Sums without finite contributors
// are missing, including totals over no rows; counts remain zero.

export {
  type ConformanceDriver,
  type ConformanceReport,
  checkGridSource,
  type FixtureColumn,
  type FixtureInsert,
  type FixturePivot,
  type FixtureRequest,
  type FixtureTotals,
  type FixtureValue,
  GRID_SOURCE_FIXTURES,
  type SourceFixture,
} from "./grid/conformance.ts";
