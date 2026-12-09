// Herceg's own style rules in a page: constructed stylesheets, which a
// Content Security Policy that refuses style elements (and style
// attributes) still applies, where style elements would need the page's
// nonce. A document adopts only sheets its own window made, and a frame's
// window outlives the documents it navigates through, so each document has
// its own sheet of each set of rules, made once however many grids or
// charts use it. Its shadow roots adopt that same sheet, each for itself:
// rules do not cross into or out of a shadow root. Sheets are appended to
// those the page has adopted, which stay, and are left in place once
// adopted: their selectors match only herceg's own elements.

/** Each document's sheets, by their rules. */
const made = new WeakMap<Document, Map<string, CSSStyleSheet>>();

/** Where sheets are adopted: a document, or a shadow root. */
export type StyleScope = Document | ShadowRoot;

/** The document or shadow root `node` is in, or null while it is in neither (not yet attached). */
export function scopeOf(node: Node): StyleScope | null {
  const root = node.getRootNode();
  return "adoptedStyleSheets" in root ? (root as StyleScope) : null;
}

/**
 * Adopts `rules` into `scope` once, in a sheet its document's window made.
 * Returns false where the browser has no constructed sheets.
 */
export function adoptSheet(scope: StyleScope, rules: string): boolean {
  const document = scope.nodeType === 9 ? (scope as Document) : scope.ownerDocument!;
  const view = document.defaultView;
  if (!view) return false;
  try {
    let sheets = made.get(document);
    if (!sheets) {
      sheets = new Map();
      made.set(document, sheets);
    }
    let sheet = sheets.get(rules);
    if (!sheet) {
      sheet = new view.CSSStyleSheet();
      sheet.replaceSync(rules);
      sheets.set(rules, sheet);
    }
    if (!scope.adoptedStyleSheets.includes(sheet))
      scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet];
    return true;
  } catch {
    return false;
  }
}
