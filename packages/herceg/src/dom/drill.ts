// Drilling into treemaps, sunbursts, and trees with `interaction.zoom`: a click on a
// node with nodes under it (unless the chart's row selection takes clicks,
// which then select its rows) and Enter on the node the keyboard reads
// show the subtree under it; a click on a sunburst's middle (painted or
// left empty), Backspace, and the toolbar's buttons (unless
// `interaction.toolbar` is false) go back up, and 0 to the whole tree. The path the tree draws above itself is the breadcrumbs:
// native buttons lie over each step but the last, invisible until focused,
// so the pointer, the Tab key, and screen readers reach the steps the
// drawing shows. Each change
// is reported as a `drill` event; it is made on the tree drawn, and a node
// a change of data not drawn yet takes gives way to its nearest ancestor.
//
// Trees in facet panels share one root: every panel draws the path, the
// first panel's buttons are the ones the Tab key and screen readers reach
// (the others take the pointer only), and one toolbar in the chart's
// corner goes up in all of them. A subplot's tree has a root, a path, and
// a toolbar in its corner of its own. Clicks act in the panel clicked, keys
// in the panel the keyboard reads.

import type { Drill } from "../marks/tree-data.ts";
import type { ItemPanel } from "../model/item-views.ts";
import type { ChangeCause } from "../model/model.ts";
import type { Scene } from "../scene/scene.ts";
import { type Controls as ChartControls, type ControlsHost, listens } from "./controls.ts";
import { pressOf, RESET_GLYPH, Toolbar, toolbars } from "./toolbar.ts";

/** A panel drawing a tree, with the key of its state and the tree's drill. */
type TreePanel = ItemPanel & { state: string; drill: Drill };

export class Controls implements ChartControls {
  readonly busy = false;
  readonly #host: ControlsHost;
  readonly #root: HTMLElement;
  /** A toolbar per state: "" for the chart's one (or every facet panel's), a subplot's id for its own. */
  readonly #toolbars = new Map<string, Toolbar>();
  /** The breadcrumbs' buttons, over the steps each tree draws. */
  readonly #path: HTMLElement;
  /** What the buttons were made for, so a frame that changes nothing keeps them (and focus). */
  #crumbs = "";
  /** The step each breadcrumb's button opens: its node, and its panel's key. */
  readonly #steps = new WeakMap<Element, [node: string | null, panel: string]>();
  readonly #stop: (() => void)[] = [];

  constructor(host: ControlsHost) {
    this.#host = host;
    const root = host.chart.root;
    this.#root = root;
    const document = root.ownerDocument;
    this.#path = document.createElement("nav");
    this.#path.style.cssText = "position:absolute;left:0;top:0";
    root.append(this.#path);
    // Ahead of the chart's keys, which read the nodes with the arrows.
    listens(root, this.#stop)("keydown", (event) => this.#key(event), { capture: true });
    // One listener for every breadcrumb, ended with the chart: the page may
    // keep the buttons, which must not keep the chart.
    listens(this.#path, this.#stop)("click", (event) => {
      const step = this.#steps.get(event.target as Element);
      if (step) this.#open(step[0], step[1], pressOf(event.detail));
    });
    // A click or Enter that the chart's interaction code finds drills (one
    // on a node with nodes under it, or on a sunburst's middle) drills here,
    // before the click is reported.
    const { model } = host;
    const drills = (
      item: string | undefined,
      key: string,
      x: number,
      y: number,
      cause: ChangeCause,
    ) => {
      const panel = key || undefined;
      if (item !== undefined) this.#clicked(item, panel, cause);
      else if (this.#drill(panel)?.out?.(x, y)) this.#up(panel, cause);
    };
    model.drills = drills;
    this.#stop.push(() => {
      if (model.drills === drills) model.drills = undefined;
    });
  }

  /** Charts load these controls only while `interaction.zoom` is on: nothing changes here. */
  update(): void {}

  /**
   * The toolbar for state `state`, made the first time: apart from where
   * its tree is drawn, which Firefox would keep for its buttons (see
   * orbit.ts). They act in the first panel drawn with the state, whichever
   * facet panels are drawn now.
   */
  #toolbar(state: string, label: string): Toolbar {
    const { model } = this.#host;
    let toolbar = this.#toolbars.get(state);
    if (toolbar) return toolbar;
    const panel = () => this.#trees().find((tree) => tree.state === state)?.key;
    const name = () => model.say("tree", "Tree") + (state === "" ? "" : `, ${label}`);
    toolbar = new Toolbar(this.#root, () => model.say, name, [
      {
        label: () => model.say("levelUp", "Up one level"),
        glyph: "M4 9l4-4 4 4M8 5v7",
        act: (cause) => this.#up(panel(), cause),
      },
      {
        label: () => model.say("showTree", "Show the whole tree"),
        glyph: RESET_GLYPH,
        act: (cause) => this.#open(null, panel(), cause),
      },
    ]);
    this.#toolbars.set(state, toolbar);
    return toolbar;
  }

  draw(scene: Scene): void {
    const trees = this.#trees();
    const states = new Map<string, TreePanel>();
    for (const tree of trees) if (!states.has(tree.state)) states.set(tree.state, tree);
    for (const [state, toolbar] of this.#toolbars)
      if (!states.has(state)) {
        toolbar.dispose();
        this.#toolbars.delete(state);
      }
    for (const [state, tree] of states) {
      const toolbar = this.#toolbar(state, tree.label);
      toolbar.style(scene.theme);
      toolbar.place(scene, tree);
      toolbar.shown =
        toolbars(this.#host) && this.#host.model.items?.drillRoot(tree.key)?.key != null;
    }
    this.#placeCrumbs(trees, scene);
  }

  dispose(): void {
    for (const stop of this.#stop.splice(0)) stop();
    for (const toolbar of this.#toolbars.values()) toolbar.dispose();
    this.#toolbars.clear();
    this.#path.remove();
  }

  /** The panels drawing trees their settings drill, in order, with their states and drills. */
  #trees(): TreePanel[] {
    return (this.#host.model.items?.panels ?? []).flatMap((panel) => {
      const drill = this.#drill(panel.key);
      return drill ? [{ ...panel, drill }] : [];
    });
  }

  /** The tree drawn in panel `panel` (the chart's one by default), if its settings drill it. */
  #drill(panel?: string): Drill | undefined {
    const { model } = this.#host;
    return model.interactionOf(panel)?.zoom ? model.items?.result(panel)?.drill : undefined;
  }

  #clicked(key: string, panel: string | undefined, cause: ChangeCause): void {
    const drill = this.#drill(panel);
    if (!drill) return;
    // A sunburst's middle, or a tree's drawn root, is what it is drilled into: a click there goes up.
    if (key === drill.key) this.#up(panel, cause);
    // While a drill plays, a sector leaving the view opens too.
    else if (
      drill.opens(key) ||
      (this.#host.model.items?.transitionItems && drill.opensInTree(key))
    )
      this.#open(key, panel, cause);
  }

  /** Drills panel `panel`'s tree into the node keyed `key` (null: the whole tree), and says where it is now. */
  #open(key: string | null, panel: string | undefined, cause: ChangeCause): void {
    const { chart, model } = this.#host;
    const items = model.items;
    items?.by(cause, () => items.setDrillRoot(key, panel));
    const say = () => {
      // Its steps as its breadcrumbs name them (through the fields' displays), drawn or not.
      const path = model.items?.result(panel)?.drill?.labels ?? [];
      const where =
        path.length > 0 ? `${path.join(" / ")}.` : model.say("wholeTree", "The whole tree.");
      // Facet panels share the root: one goes, they all go.
      const shared = model.config.facet && model.say("everyPanel", "In every panel.");
      this.#host.announce([where, shared, model.layoutSummary(panel)].filter(Boolean).join(" "));
    };
    // What is said is what the chart shows: drawn now, or as the drill
    // starts to move (`animation.values`), which drawing now would stop.
    const animation = model.config.animation;
    if (typeof animation === "object" && animation.values && model.drilled) {
      const stop = chart.on("render", () => {
        stop();
        say();
      });
      return;
    }
    chart.render();
    say();
  }

  /** Goes up a level from the root set in panel `panel`, which a frame may not have drawn yet. */
  #up(panel: string | undefined, cause: ChangeCause): void {
    const root = this.#host.model.items?.drillRoot(panel);
    if (root?.key == null) return;
    this.#open(root.path.at(-2)?.key ?? null, panel, cause);
  }

  /**
   * Backspace goes up, and 0 shows the whole tree, in the panel read; Enter
   * on a node drills through the chart's interaction code, as a click does.
   */
  #key(event: KeyboardEvent): void {
    if (event.target !== this.#root) return;
    // The panel the keyboard reads; without a cursor, the chart's one tree, if it has one.
    const cursor = this.#host.cursor();
    const [first] = this.#trees();
    const panel = cursor ? cursor.panel : first?.state === "" ? first.key : undefined;
    const drill = panel === undefined ? undefined : this.#drill(panel);
    if (!drill) return;
    // Backspace and 0 go from the root set, though a frame may not have drawn it yet.
    const drilled = this.#host.model.items?.drillRoot(panel)?.key != null;
    if (event.key === "Backspace" && drilled) this.#up(panel, "keyboard");
    else if (event.key === "0" && drilled) this.#open(null, panel, "keyboard");
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  /**
   * A button over each step of each tree's path but the last, which names
   * where the tree is; of trees sharing a root, those of the first take the
   * Tab key and screen readers, the others the pointer only.
   */
  #placeCrumbs(trees: readonly TreePanel[], scene: Scene): void {
    const name = this.#host.model.say("path", "Path");
    const made = JSON.stringify([
      name,
      trees.map(({ key, label, drill }) => [key, label, drill.crumbs]),
    ]);
    if (made === this.#crumbs) return;
    this.#crumbs = made;
    this.#path.setAttribute("aria-label", name);
    const document = this.#root.ownerDocument;
    // A step pressed from the keyboard goes; focus stays in the chart.
    const focused = this.#path.contains(document.activeElement);
    const { theme } = scene;
    const font = `${theme.fontSize}px ${theme.font}`;
    const reached = new Set<string>();
    const navs = trees.map(({ key, label, state, drill }) => {
      // Inside a chart of one tree, the chart's nav is the tree's.
      const nav = trees.length === 1 ? this.#path : document.createElement("nav");
      const read = !reached.has(state);
      reached.add(state);
      if (nav !== this.#path) {
        nav.setAttribute("aria-label", state === "" ? name : `${name}, ${label}`);
        if (!read) nav.setAttribute("aria-hidden", "true");
      }
      const parts = drill.crumbs.map(({ key: node, label: name, x, y, width, height }, i) => {
        const last = i === drill.crumbs.length - 1;
        const part = document.createElement(last ? "span" : "button");
        part.textContent = name;
        // The drawing shows the text; the element is there to be pressed, focused, and read.
        part.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${width}px;height:${height}px;padding:0;margin:0;border:0;background:transparent;color:transparent;font:${font};white-space:nowrap;overflow:hidden;cursor:${last ? "default" : "pointer"}`;
        if (last) part.setAttribute("aria-current", "location");
        else {
          (part as HTMLButtonElement).type = "button";
          if (!read) part.tabIndex = -1;
          this.#steps.set(part, [node, key]);
        }
        return part;
      });
      nav.replaceChildren(...parts);
      return nav;
    });
    if (trees.length !== 1) this.#path.replaceChildren(...navs);
    if (focused) this.#root.focus();
  }
}
