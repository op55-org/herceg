// What the checks of options, specs, fields, and grids' columns say of a
// format given as text; apart, as each loads on its own.

/** A pattern given as text (d3-format's, strftime's) as the format it is here. */
export function formatHere(pattern: string): string {
  const [, prefix, number] = /^(\$?)([-+( ]?,?(?:\.\d+)?~?[defgs%]?)$/.exec(pattern) ?? [];
  if (number)
    return `{ number: ${JSON.stringify(number)}${prefix && `, prefix: ${JSON.stringify(prefix)}`} }`;
  if (/%[a-z]/i.test(pattern)) return `{ time: ${JSON.stringify(pattern)} }`;
  return '{ number: ",.0f" }, { time: "%b %Y" }, or Intl options such as { style: "currency", currency: "USD" }';
}
