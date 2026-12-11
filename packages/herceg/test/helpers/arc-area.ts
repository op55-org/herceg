/** Signed filled area of an SVG path made of M, L, circular A, and Z commands. */
export function arcPathArea(path: string): number {
  const tokens = path.match(/[MLAZ]|[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi)!;
  let at = 0;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let area = 0;
  const number = () => Number(tokens[at++]!);
  const line = (ex: number, ey: number) => {
    area += (x * ey - ex * y) / 2;
    x = ex;
    y = ey;
  };
  while (at < tokens.length) {
    const command = tokens[at++];
    if (command === "M") {
      x = sx = number();
      y = sy = number();
    } else if (command === "L") line(number(), number());
    else if (command === "Z") line(sx, sy);
    else if (command === "A") {
      const rx = number();
      const ry = number();
      const rotation = number();
      if (rx !== ry || rotation !== 0) throw new Error("Expected circular SVG arcs");
      const large = number();
      const clockwise = number();
      const ex = number();
      const ey = number();
      const chord = Math.hypot(ex - x, ey - y);
      // SVG scales radii up if they cannot reach both endpoints.
      const radius = Math.max(rx, chord / 2);
      const minor = 2 * Math.asin(Math.min(1, chord / (2 * radius)));
      const sweep = (large ? 2 * Math.PI - minor : minor) * (clockwise ? 1 : -1);
      line(ex, ey);
      area += (radius * radius * (sweep - Math.sin(sweep))) / 2;
    } else throw new Error(`Unexpected SVG command: ${command}`);
  }
  return area;
}
