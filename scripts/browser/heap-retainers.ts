/// <reference types="node" />
// What holds objects a test expected to be collected, read from a heap
// snapshot of WebKit's page (the inspector's `Heap.snapshot`, JavaScriptCore's
// "Inspector" format): each object's holders, what holds those, and the
// shortest ways in from the snapshot's root. These are hints, picked among
// the paths, not all of them. The test puts the objects in an array in a
// global of the page, whose name it gives, so that they can be found among
// the snapshot's nodes; that array is left out.

interface Snapshot {
  /** Per node: its id, size, index in `nodeClassNames`, and flags. */
  nodes: number[];
  nodeClassNames: string[];
  /** Per edge: the ids of its ends, its index in `edgeTypes`, and its index or name. */
  edges: number[];
  edgeTypes: string[];
  edgeNames: string[];
}

/** An edge into or out of a node: the node at its other end, and how it is named. */
type Edge = readonly [node: number, label: string];

const NODE_FIELDS = 4;
const EDGE_FIELDS = 4;
/** How many of an object's holders are told, and how many steps up from each. */
const MOST_HOLDERS = 10;
const CHAIN = 8;
/** How many ways in from the root are told. */
const WAYS = 3;

/** How a path reads an edge: a property, a closure's variable, an index, or the engine's own. */
function label(type: string | undefined, data: number, names: readonly string[]): string {
  if (type === "Property") return `.${names[data]}`;
  if (type === "Variable") return ` (variable ${names[data]})`;
  if (type === "Index") return `[${data}]`;
  return " (internal)";
}

/** What the page tells of the snapshot's objects, by their ids. */
export interface HeapPage {
  /** A name for the object, where the page has one (a function's source). */
  describe(id: number): Promise<string | undefined>;
  /** Which of `containers` (maps and sets) hold `id` as a key or a value. */
  containing(id: number, containers: readonly number[]): Promise<number[]>;
}

/**
 * What holds the objects in the array that the page's global `name` holds,
 * one paragraph each; empty when there is no such array.
 */
export async function retainers(text: string, name: string, page: HeapPage): Promise<string> {
  const snapshot = JSON.parse(text) as Snapshot;
  const count = snapshot.nodes.length / NODE_FIELDS;
  const ids = new Int32Array(count);
  const classes: string[] = [];
  const indexOf = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    ids[i] = snapshot.nodes[i * NODE_FIELDS]!;
    classes.push(snapshot.nodeClassNames[snapshot.nodes[i * NODE_FIELDS + 2]!] ?? "?");
    indexOf.set(ids[i]!, i);
  }
  const out: Edge[][] = Array.from({ length: count }, () => []);
  const into: Edge[][] = Array.from({ length: count }, () => []);
  for (let e = 0; e < snapshot.edges.length; e += EDGE_FIELDS) {
    const from = indexOf.get(snapshot.edges[e]!);
    const to = indexOf.get(snapshot.edges[e + 1]!);
    if (from === undefined || to === undefined) continue;
    const type = snapshot.edgeTypes[snapshot.edges[e + 2]!];
    const edge = label(type, snapshot.edges[e + 3]!, snapshot.edgeNames);
    out[from]!.push([to, edge]);
    into[to]!.push([from, edge]);
  }
  const marker = out
    .flatMap((edges) => edges.filter(([, edge]) => edge === `.${name}`))
    .map(([node]) => node)
    .find((node) => classes[node] === "Array");
  if (marker === undefined) return "";
  const held = out[marker]!.filter(([, edge]) => edge.startsWith("[")).map(([node]) => node);

  const named = new Map<number, string>();
  const nameOf = async (node: number) => {
    let text = named.get(node);
    if (text === undefined) {
      const described = classes[node] === "Function" ? await page.describe(ids[node]!) : undefined;
      text = `${classes[node]}#${ids[node]}${described ? ` ${described}` : ""}`;
      named.set(node, text);
    }
    return text;
  };
  // The snapshot records no edges from a map's or a set's entries: the
  // page says which of them hold each object, as holders beside the
  // recorded ones. A WeakMap's entries are not looked up.
  const collections = classes.flatMap((kind, node) =>
    kind === "Map" || kind === "Set" ? [ids[node]!] : [],
  );
  const entries = new Map<number, Edge[]>();
  const holdersOf = async (node: number): Promise<Edge[]> => {
    let found = entries.get(node);
    if (!found) {
      const containers = await page.containing(ids[node]!, collections);
      found = containers.flatMap((id) => {
        const holder = indexOf.get(id);
        return holder === undefined ? [] : [[holder, " (entry)"] as const];
      });
      entries.set(node, found);
    }
    return [...into[node]!.filter(([from]) => from !== marker), ...found];
  };

  // What holds each object, then what holds that, a few steps up: the
  // chain ends at the root, at the object itself (one of its own closures,
  // say, with nothing else holding it), or at an object nothing recorded
  // holds. Those are marked without an edge: what a pointer on the stack
  // points to (JavaScriptCore scans the stack conservatively), and async
  // functions waiting on a promise. The root's edges include what DOM
  // wrappers visit beyond their own edges (an observer's callback), so a
  // chain may reach the root sooner than it is.
  const root = indexOf.get(0)!;
  const paragraphs: string[] = [];
  for (const node of held) {
    const holders = await holdersOf(node);
    const lines = [`${await nameOf(node)} is held by:`];
    if (holders.length === 0)
      lines.push("  nothing the snapshot records (a pointer on the stack?)");
    for (const [from, edge] of holders.slice(0, MOST_HOLDERS)) {
      const steps = [`${await nameOf(from)}${edge}`];
      const shown = new Set([marker, from]);
      let end = "...";
      for (let step = 0, current = from; step < CHAIN; step++) {
        const all = await holdersOf(current);
        const up = all.filter(([holder]) => !shown.has(holder));
        // The root first, then a way out of the object's own cycle.
        const next =
          up.find(([holder]) => holder === root) ?? up.find(([holder]) => holder !== node) ?? up[0];
        if (!next) {
          end = all.length > 0 ? "(a cycle)" : "(nothing recorded holds it)";
          break;
        }
        const [holder, via] = next;
        if (holder === node || holder === root) {
          end = `(${holder === node ? "the object itself" : "root"}${via})`;
          break;
        }
        steps.push(`${await nameOf(holder)}${via}`);
        shown.add(holder);
        current = holder;
      }
      lines.push(`  ${steps.join(" <- ")} <- ${end}`);
    }
    if (holders.length > MOST_HOLDERS) lines.push(`  and ${holders.length - MOST_HOLDERS} more`);
    // The ways in from the root, found from the object up through what holds
    // it (recorded edges only): what keeps a cycle of the object's own.
    const ways = fromRoot(node, into, root, marker);
    lines.push(
      ways.length > 0
        ? "and reached from the root by:"
        : "and reached by no recorded way from the root",
    );
    for (const way of ways) {
      const steps = [];
      for (const [holder, edge] of way)
        steps.push(holder === root ? `(root${edge})` : `${await nameOf(holder)}${edge}`);
      lines.push(`  ${steps.join(" <- ")}`);
    }
    paragraphs.push(lines.join("\n"));
  }
  return paragraphs.join("\n");
}

/**
 * The shortest ways from the root to `node`, at most WAYS of them, each
 * entering through a different object the root holds: the holders from
 * `node`'s up to that object, and the root's edge to it last.
 */
function fromRoot(node: number, into: Edge[][], root: number, marker: number): Edge[][] {
  // Toward `node` from each holder reached: the next object down, and how it holds it.
  const down = new Map<number, Edge>([[node, [node, ""]]]);
  const queue = [node];
  const ways: Edge[][] = [];
  for (let i = 0; i < queue.length && ways.length < WAYS; i++) {
    const current = queue[i]!;
    for (const [from, edge] of into[current]!) {
      if (from === root) {
        const way: Edge[] = [];
        for (let at = current; at !== node; at = down.get(at)![0])
          way.unshift([at, down.get(at)![1]]);
        way.push([root, edge]);
        ways.push(way);
        break;
      }
      if (from === marker || down.has(from)) continue;
      down.set(from, [current, edge]);
      queue.push(from);
    }
  }
  return ways;
}
