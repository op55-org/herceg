// Text split into the characters people read, which may be several code
// points each: letters with their marks, flags, and joined emoji.

/** Made once, where text needs it: making one is slow. */
let segmenter: Intl.Segmenter | undefined;

/** The characters people read in `text`: native extended graphemes, or conservative grouping for the admitted repertoire. */
export function* graphemeClusters(text: string): Iterable<string> {
  // Before the combining marks, only "\r\n" is of several code points.
  if (!/[^ -\u02ff]/.test(text)) return yield* text;
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    segmenter ??= new Intl.Segmenter("und", { granularity: "grapheme" });
    for (const { segment } of segmenter.segment(text)) yield segment;
    return;
  }
  // Grapheme_Extend includes the Lm halfwidth kana marks FF9E/FF9F and
  // variation selectors. Other spacing modifier letters remain independent.
  // Joiners, emoji modifiers, and flags are grouped here but refused by admission.
  let cluster = "";
  let joined = false;
  for (const char of text) {
    if (
      cluster &&
      (joined ||
        /\p{Mark}|\p{Grapheme_Extend}|\p{Emoji_Modifier}|\u200d/u.test(char) ||
        /^\p{Regional_Indicator}{2}$/u.test(cluster + char))
    )
      cluster += char;
    else {
      if (cluster) yield cluster;
      cluster = char;
    }
    joined = char === "\u200d";
  }
  if (cluster) yield cluster;
}
