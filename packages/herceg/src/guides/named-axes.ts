// The value axes of a chart's `yAxes`: the names they may take, and what
// subplots may set of them. The spec's checks and the guide compiler, which
// checks code options, refuse the same things in the same words.

/** Names `yAxes` cannot declare, with what each names already. */
const TAKEN: Readonly<Record<string, string>> = {
  x: "the x scale",
  y: "the y scale",
  yRight: "the right y axis' scale",
  y_right: "the right y axis' scale in Python",
  left: "the y scale as marks' axis",
  right: "the right y axis' scale as marks' axis",
};

/**
 * Why a value axis of `yAxes` cannot be named `name`: one x, y, or yRight
 * answer to, one declared before it (`before`: each name's place in the
 * list and side), or a name of the chart's `scales`; undefined where it can.
 */
export function axisNameProblem(
  name: string,
  before: ReadonlyMap<string, readonly [at: number, side: string]>,
  scales: object | undefined,
): string | undefined {
  if (Object.hasOwn(TAKEN, name))
    return `${JSON.stringify(name)} is ${TAKEN[name]}; give the value axis another name`;
  const earlier = before.get(name);
  if (earlier)
    return `${JSON.stringify(name)} is declared at yAxes[${earlier[0]}] already, on the ${earlier[1]}; give this value axis another name`;
  if (scales && Object.hasOwn(scales, name))
    return `${JSON.stringify(name)} names a scale of the chart's scales too; give the value axis another name`;
  return undefined;
}

/** Why a subplot cannot set value axis `name`: the chart declares none so in `declared`. */
export function undeclaredProblem(name: string, declared: readonly string[]): string {
  return `the chart declares no value axis ${JSON.stringify(name)} in yAxes; ${
    declared.length > 0
      ? `name one of ${declared.map((one) => JSON.stringify(one)).join(", ")}`
      : "declare it in the chart's yAxes"
  }`;
}

/** The settings of a value axis of `yAxes` that are the chart's alone, which subplots leave to it. */
export const CHART_KEYS = ["place", "scope", "repeat"] as const;

/** Why a subplot cannot set `key` of value axis `at` of `yAxes`. */
export function chartKeyProblem(key: string, at: number): string {
  return `a value axis' ${key} is the chart's; give it on the chart's yAxes[${at}]`;
}
