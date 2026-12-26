// How a <Chart> reads its children: each element among them adds what its
// props describe (a mark, a guide, panels) to the chart's options.

import type { ChartMark, GuideOptions, Chart as HercegChart, Panels } from "herceg";
import {
  Children,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";

/**
 * What a chart's children add to its options: marks, guides, and (from
 * layout elements) its panels; and elements it renders (`<Anchor>`'s), with
 * `chart`, its chart once made.
 */
export interface Parts {
  marks: ChartMark[];
  guides: GuideOptions[];
  panels?: Panels | undefined;
  rendered: ReactElement[];
  chart: RefObject<HercegChart | null>;
}

/**
 * What a <Panel> or an <Inset> gives the elements inside it (see
 * layout.tsx): its panel's id, and their props in it, refused where a
 * `panel` of their own names another.
 */
export interface Placing {
  readonly panel: string;
  props<P extends object>(type: unknown, props: P): P;
}

/** An element that renders nothing and adds to its chart's options. */
export interface PartElement<P> {
  (props: P): null;
  displayName: string;
  /**
   * Adds what the element's props describe, as `placing` says inside a
   * panel; `key` is its key after its fragments' keys, for what it renders.
   */
  addTo: (props: P, parts: Parts, placing: Placing | undefined, key: string) => void;
}

export function partElement<P>(
  displayName: string,
  addTo: PartElement<P>["addTo"],
): PartElement<P> {
  return Object.assign(() => null, { displayName, addTo });
}

/**
 * Calls `visit` with each element among `children`, those in fragments
 * included, and its key: after its fragments' keys (`scope`), each ending in
 * ":" (which `Children.toArray`'s keys never have before a "."), so that
 * what it renders keeps its identity as fragments come and go.
 */
export function eachElement(
  children: ReactNode,
  visit: (element: ReactElement, key: string) => void,
  scope = "",
): void {
  for (const child of Children.toArray(children)) {
    if (!isValidElement<{ children?: ReactNode }>(child)) continue;
    const key = scope + child.key;
    if (child.type === Fragment) eachElement(child.props.children, visit, `${key}:`);
    else visit(child, key);
  }
}

/** Adds what `children` describe to `parts`, marks and guides as `placing` says inside a panel. */
export function collect(children: ReactNode, parts: Parts, placing?: Placing): void {
  eachElement(children, ({ type, props }, key) => {
    const { addTo } = type as Partial<PartElement<unknown>>;
    if (typeof addTo !== "function")
      throw new Error(
        "<Chart> children must be mark elements such as <Line> or <Rule>, not components wrapping them: call a function that returns marks, or pass marks={...}",
      );
    addTo(props, parts, placing, key);
  });
}
