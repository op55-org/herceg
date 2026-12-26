/** Whether a pixel is inside a polygon of pixels, by the even-odd rule. */
export function insidePolygon(
  polygon: readonly (readonly [number, number])[],
  px: number,
  py: number,
): boolean {
  let odd = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]!;
    const [xj, yj] = polygon[j]!;
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) odd = !odd;
  }
  return odd;
}
