import type { MovingItem, PanelTween } from "../../src/dom/value-transition.ts";

/** What of one kind (bars, points, a stack's layers, ...) a panel of a value transition moves. */
export function movesOf<K extends MovingItem["kind"]>(panel: PanelTween, kind: K) {
  return panel.items.filter(
    (item): item is Extract<MovingItem, { readonly kind: K }> => item.kind === kind,
  );
}
