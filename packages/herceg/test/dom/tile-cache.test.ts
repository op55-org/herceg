import { describe, expect, it } from "vitest";
import { TileCache, type TileLimits, type WantedTile } from "../../src/dom/tile-cache.ts";

const LIGHT = "https://tiles.test/{z}/{x}/{y}.png";
const DARK = "https://tiles.test/dark/{z}/{x}/{y}.png";

const tile = (name: string, template = LIGHT, bytes = 1): WantedTile => ({
  url: `${template === LIGHT ? "light" : "dark"}/${name}`,
  template,
  bytes,
});

/** A cache over a loader the test settles by hand, recording what happens. */
function harness(limits: TileLimits = { loading: 6, images: 128, bytes: 1e9 }) {
  const pending = new Map<string, (image: string | undefined) => void>();
  const asked: string[] = [];
  const stopped: string[] = [];
  const events: string[] = [];
  const cache = new TileCache<string>(
    (url, done) => {
      asked.push(url);
      pending.set(url, done);
      return () => {
        stopped.push(url);
        pending.delete(url);
      };
    },
    {
      visible: () => true,
      ready: (url) => events.push(`ready ${url}`),
      failed: (url) => events.push(`failed ${url}`),
      stopped: (template) => events.push(`stopped ${template === LIGHT ? "light" : "dark"}`),
    },
    limits,
  );
  const settle = (url: string, ok: boolean) => {
    const done = pending.get(url);
    if (!done) throw new Error(`${url} is not loading`);
    pending.delete(url);
    done(ok ? `image of ${url}` : undefined);
  };
  return { cache, pending, asked, stopped, events, settle };
}

describe("TileCache", () => {
  it("asks for nothing until started, then for the demand in its order, a few at a time", () => {
    const { cache, asked, settle } = harness({ loading: 2, images: 128, bytes: 1e9 });
    cache.demand([tile("a"), tile("b"), tile("c")]);
    expect(asked).toEqual([]);
    cache.start();
    expect(asked).toEqual(["light/a", "light/b"]);
    settle("light/b", true);
    expect(asked).toEqual(["light/a", "light/b", "light/c"]);
    expect(cache.image("light/b")).toBe("image of light/b");
    expect(cache.image("light/a")).toBeUndefined();
  });

  it("loads a tile several panels show once", () => {
    const { cache, asked } = harness();
    cache.demand([tile("a"), tile("a"), tile("b")]);
    cache.start();
    cache.start();
    expect(asked).toEqual(["light/a", "light/b"]);
  });

  it("stops loads a frame no longer shows and ignores their late calls", () => {
    const { cache, pending, stopped, events } = harness();
    cache.demand([tile("a"), tile("b")]);
    cache.start();
    const late = pending.get("light/a")!;
    cache.demand([tile("b")]);
    expect(stopped).toEqual(["light/a"]);
    late("image");
    expect(cache.image("light/a")).toBeUndefined();
    expect(events).toEqual([]);
  });

  it("keeps ready tiles out of view until room is needed, least recently shown first", () => {
    const { cache, asked, settle } = harness({ loading: 6, images: 2, bytes: 1e9 });
    cache.demand([tile("a")]);
    cache.start();
    settle("light/a", true);
    cache.demand([tile("b")]);
    cache.start();
    settle("light/b", true);
    // Both held: back to the first view asks for nothing.
    cache.demand([tile("a")]);
    cache.start();
    expect(asked).toEqual(["light/a", "light/b"]);
    // A third evicts the one shown longest ago (b, shown before this demand), not a.
    cache.demand([tile("a"), tile("c")]);
    cache.start();
    expect(asked).toEqual(["light/a", "light/b", "light/c"]);
    expect(cache.image("light/b")).toBeUndefined();
    expect(cache.image("light/a")).toBe("image of light/a");
  });

  it("holds no more decoded bytes than its ceiling, loading ones included", () => {
    const { cache, asked, settle } = harness({ loading: 6, images: 128, bytes: 10 });
    cache.demand([tile("a", LIGHT, 4), tile("b", LIGHT, 4), tile("c", LIGHT, 4)]);
    cache.start();
    expect(asked).toEqual(["light/a", "light/b"]);
    settle("light/a", true);
    // a is shown, so it stays: c waits for room.
    expect(asked).toEqual(["light/a", "light/b"]);
    cache.demand([tile("b", LIGHT, 4), tile("c", LIGHT, 4)]);
    cache.start();
    expect(asked).toEqual(["light/a", "light/b", "light/c"]);
    expect(cache.image("light/a")).toBeUndefined();
  });

  it("asks for a failed tile again only once a frame stops and starts showing it", () => {
    const { cache, asked, settle } = harness();
    cache.demand([tile("a"), tile("b")]);
    cache.start();
    settle("light/b", true);
    settle("light/a", false);
    expect(cache.failed("light/a")).toBe(true);
    cache.demand([tile("a"), tile("b")]);
    cache.start();
    expect(asked).toEqual(["light/a", "light/b"]);
    cache.demand([tile("b")]);
    cache.demand([tile("a"), tile("b")]);
    cache.start();
    expect(asked).toEqual(["light/a", "light/b", "light/a"]);
  });

  it("stops a source whose first view's tiles all failed before any loaded", () => {
    const { cache, asked, settle, events } = harness({ loading: 2, images: 128, bytes: 1e9 });
    cache.demand([tile("a"), tile("b"), tile("c")]);
    cache.start();
    settle("light/a", false);
    settle("light/b", false);
    expect(cache.stopped(LIGHT)).toBe(false);
    settle("light/c", false);
    expect(cache.stopped(LIGHT)).toBe(true);
    expect(events.at(-1)).toBe("stopped light");
    // Panning and zooming ask for nothing more.
    cache.demand([tile("d"), tile("e")]);
    cache.start();
    cache.demand([tile("a"), tile("f")]);
    cache.start();
    expect(asked).toEqual(["light/a", "light/b", "light/c"]);
    // Other settings start afresh.
    cache.clear();
    cache.demand([tile("d")]);
    cache.start();
    expect(asked.at(-1)).toBe("light/d");
  });

  it("takes the next view as the first where the first moved off a tile before it settled", () => {
    const { cache, asked, settle } = harness({ loading: 1, images: 128, bytes: 1e9 });
    cache.demand([tile("a"), tile("b")]);
    cache.start();
    // One tile missing (a server's 404), and a pan before b, which may load, settled.
    settle("light/a", false);
    cache.demand([tile("c")]);
    expect(cache.stopped(LIGHT)).toBe(false);
    cache.start();
    expect(asked).toEqual(["light/a", "light/b", "light/c"]);
    settle("light/c", false);
    expect(cache.stopped(LIGHT)).toBe(true);
  });

  it("counts a first view's failures after it moved on from them", () => {
    const { cache, settle } = harness({ loading: 2, images: 128, bytes: 1e9 });
    cache.demand([tile("a"), tile("b")]);
    cache.start();
    settle("light/a", false);
    settle("light/b", false);
    expect(cache.stopped(LIGHT)).toBe(true);
    // Failed tiles shown again count as failed in a view taken as the first.
    const again = harness({ loading: 1, images: 128, bytes: 1e9 });
    again.cache.demand([tile("a"), tile("b")]);
    again.cache.start();
    again.settle("light/a", false);
    again.cache.demand([tile("a"), tile("c")]);
    again.cache.start();
    again.settle("light/c", false);
    expect(again.cache.stopped(LIGHT)).toBe(true);
  });

  it("takes the next view as the first where the first moved off before anything settled", () => {
    const { cache, settle } = harness();
    cache.demand([tile("a")]);
    cache.start();
    cache.demand([tile("b")]);
    cache.start();
    settle("light/b", false);
    expect(cache.stopped(LIGHT)).toBe(true);
  });

  it("never stops a source one tile of which loaded", () => {
    const { cache, asked, settle } = harness();
    cache.demand([tile("a"), tile("b")]);
    cache.start();
    settle("light/a", true);
    settle("light/b", false);
    cache.demand([tile("c"), tile("d")]);
    cache.start();
    settle("light/c", false);
    settle("light/d", false);
    expect(cache.stopped(LIGHT)).toBe(false);
    cache.demand([tile("e")]);
    cache.start();
    expect(asked.at(-1)).toBe("light/e");
  });

  it("keeps each template's fate apart: a dark source stops while the light one loads", () => {
    const { cache, asked, settle } = harness();
    cache.demand([tile("a", DARK)]);
    cache.start();
    settle("dark/a", false);
    expect(cache.stopped(DARK)).toBe(true);
    cache.demand([tile("a", LIGHT)]);
    cache.start();
    settle("light/a", true);
    expect(cache.stopped(LIGHT)).toBe(false);
    cache.demand([tile("b", DARK)]);
    cache.start();
    expect(asked).toEqual(["dark/a", "light/a"]);
  });

  it("settles an address two templates share for the one that asked for it last", () => {
    const { cache, settle } = harness();
    // The dark source's addresses are the light one's (as `{r}` alone may differ).
    const shared = (name: string): WantedTile => ({ ...tile(name), template: DARK });
    cache.demand([tile("a"), tile("b")]);
    cache.start();
    // The theme changes before they answer.
    cache.demand([shared("a"), shared("b")]);
    cache.start();
    settle("light/a", false);
    settle("light/b", false);
    expect(cache.stopped(DARK)).toBe(true);
    expect(cache.stopped(LIGHT)).toBe(false);
  });

  it("lets go of everything when cleared: loads stop and their late calls change nothing", () => {
    const { cache, pending, stopped, events } = harness();
    cache.demand([tile("a")]);
    cache.start();
    const late = pending.get("light/a")!;
    cache.clear();
    expect(stopped).toEqual(["light/a"]);
    late(undefined);
    expect(events).toEqual([]);
    expect(cache.failed("light/a")).toBe(false);
  });
});
