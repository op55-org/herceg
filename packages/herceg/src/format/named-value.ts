/** A row's name and written value; a value with no text leaves the name alone. */
export function namedValue(name: string, text: string): string {
  return text === "" ? name : `${name}: ${text}`;
}
