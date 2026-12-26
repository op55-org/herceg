import type { ItemChanges } from "../../src/model/item-views.ts";
import type { ChartModel } from "../../src/model/model.ts";

/** The drill roots the data changed, as the next frame of `model` reports them: each once. */
export function drillChanges(model: ChartModel): ItemChanges["drill"][] {
  const items = model.items!;
  const changes: ItemChanges["drill"][] = [];
  items.changed = (...[type, change]) => {
    if (type === "drill") changes.push(change);
  };
  items.takeFrame(1, "data")();
  return changes;
}
