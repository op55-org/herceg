// How a <Chart> reads its slot: each component in it adds what its vnode
// describes (a mark, a guide, panels) to the chart's options.

import type { ChartMark, GuideOptions, Chart as HercegChart, Panels } from "herceg";
import { Comment, Fragment, isVNode, type ShallowRef, Text, type VNode } from "vue";

/**
 * What a chart's slot adds to its options: marks, guides, and (from layout
 * components) its panels; and vnodes it renders (`<Anchor>`'s), with
 * `chart`, its chart once made.
 */
export interface Parts {
  marks: ChartMark[];
  guides: GuideOptions[];
  panels?: Panels | undefined;
  rendered: VNode[];
  chart: ShallowRef<HercegChart | null>;
}

/**
 * What a <Panel> or an <Inset> gives the components inside it (see
 * layout.ts): its panel's id, and their options in it, refused where a
 * `panel` of their own names another.
 */
export interface Placing {
  readonly panel: string;
  props<P extends object>(type: unknown, props: P): P;
}

/**
 * A component that renders nothing and adds to its chart's options. It is
 * never mounted; index.ts and the other entries type it as templates check it.
 */
export interface PartComponent {
  (): null;
  displayName: string;
  /**
   * Adds what the vnode describes, as `placing` says inside a panel; `path`:
   * the keys of its fragments and its own, or for those without, their
   * places among their siblings (as `[place]`).
   */
  addTo: (vnode: VNode, parts: Parts, placing: Placing | undefined, path: unknown[]) => void;
}

export function partComponent(displayName: string, addTo: PartComponent["addTo"]): PartComponent {
  return Object.assign(() => null, { displayName, addTo });
}

/**
 * Calls `visit` with each component's or element's vnode among `children`,
 * those of fragments (v-for, v-if) included, and its path (see `addTo`).
 */
export function eachVNode(
  children: unknown,
  visit: (vnode: VNode, path: unknown[]) => void,
  path: unknown[] = [],
): void {
  if (Array.isArray(children))
    for (let i = 0; i < children.length; i++) {
      // A vnode's key, else its place (text and nested arrays have no key).
      const child = children[i] as VNode | null;
      eachVNode(child, visit, [...path, child?.key ?? [i]]);
    }
  else if (isVNode(children)) {
    if (children.type === Fragment) eachVNode(children.children, visit, path);
    // Text and comments (such as a false v-if) are not marks.
    else if (children.type !== Comment && children.type !== Text) visit(children, path);
  }
}

/** Adds what `children` describe to `parts`, marks and guides as `placing` says inside a panel. */
export function collect(children: unknown, parts: Parts, placing?: Placing): void {
  eachVNode(children, (vnode, path) => {
    const { addTo } = vnode.type as Partial<PartComponent>;
    if (typeof addTo !== "function")
      throw new Error(
        "<Chart> children must be mark components such as <Line> or <Rule>, not components wrapping them: pass marks built with herceg's functions as :marks",
      );
    addTo(vnode, parts, placing, path);
  });
}

/** Tokens of the symbols vnodes are keyed by, held weakly: a symbol let go is forgotten. */
const symbols = /* @__PURE__ */ new WeakMap<symbol, number>();
let tokens = 0;

/**
 * A path of keys and places (see `addTo`) as one key: JSON, so that keys
 * of each kind and places stay apart, with a symbol by its name in the
 * registry, or else by its token.
 */
export function pathKey(path: unknown[]): string {
  return JSON.stringify(path, (_, v: unknown) => {
    if (typeof v !== "symbol") return v;
    const name = Symbol.keyFor(v);
    if (name !== undefined) return { for: name };
    let token = symbols.get(v);
    if (token === undefined) {
      token = ++tokens;
      symbols.set(v, token);
    }
    return { symbol: token };
  });
}
