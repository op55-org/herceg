/**
 * Tells every listener of `change`, also those a listener takes away as it
 * hears it. One that throws keeps it from no other: the first error is
 * thrown on once all have heard.
 */
export function tellAll<T>(listeners: Iterable<(change: T) => void>, change: T): void {
  const errors: unknown[] = [];
  for (const listener of [...listeners])
    try {
      listener(change);
    } catch (error) {
      errors.push(error);
    }
  if (errors.length > 0) throw errors[0];
}
