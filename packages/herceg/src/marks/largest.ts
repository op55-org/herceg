// The largest of a mark's items, which its summary names.

/**
 * The first of `items` with the largest `amount`, and whether another has as
 * much: sums and counts that are alike (or that doubles round alike) leave
 * none a summary can call the largest.
 */
export function largestOf(
  items: readonly number[],
  amount: (item: number) => number,
): { readonly item: number; readonly tied: boolean } {
  let item = items[0]!;
  let tied = false;
  for (const other of items) {
    if (amount(other) > amount(item)) [item, tied] = [other, false];
    else if (other !== item && amount(other) === amount(item)) tied = true;
  }
  return { item, tied };
}
