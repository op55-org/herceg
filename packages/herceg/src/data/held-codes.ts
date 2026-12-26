/** The codes of the categories rows hold, of `size` in the dictionary, in its order. */
export function heldCodes(codes: Int32Array, size: number): number[] {
  const held = new Uint8Array(size);
  for (const code of codes) if (code >= 0) held[code] = 1;
  return Array.from(held.keys()).filter((code) => held[code]);
}
