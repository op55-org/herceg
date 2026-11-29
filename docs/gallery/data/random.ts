// Seeded random numbers for the gallery's examples, so every render draws
// the same data.

/** Uniform and normal draws from `seed`: the same seed gives the same numbers. */
export function random(seed: number) {
  let state = seed >>> 0;
  // mulberry32: a 32-bit state, enough for a few thousand draws.
  const uniform = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  // Box–Muller.
  const normal = (mean = 0, sd = 1) =>
    mean + sd * Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
  return { uniform, normal };
}
