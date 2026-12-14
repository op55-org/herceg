import { describe, expect, it, vi } from "vitest";
import { LazyUnderlay } from "../../src/geo/underlay.ts";
import type { Panel, Scene } from "../../src/scene/scene.ts";
import type { Underlay, UnderlayHost, UnderlayModule } from "../../src/scene/underlay.ts";
import { ChartError } from "../../src/spec/errors.ts";

const panel = { basemap: {} } as Panel;
const scene = (maps: boolean): Scene => ({ panels: maps ? [panel] : [] }) as unknown as Scene;
const mapped = scene(true);
const plain = scene(false);

function deferred() {
  let resolve!: (module: UnderlayModule) => void;
  let reject!: (error: ChartError) => void;
  const promise = new Promise<UnderlayModule>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function harness() {
  const pending: ReturnType<typeof deferred>[] = [];
  const load = vi.fn(() => {
    const next = deferred();
    pending.push(next);
    return next.promise;
  });
  const host: UnderlayHost = {
    root: {} as Element,
    visible: () => true,
    repaint: vi.fn(),
    invalidate: vi.fn(),
    report: vi.fn(),
    note: vi.fn(),
    onFacesLoaded: vi.fn(() => () => {}),
  };
  const layer = {
    resume: vi.fn(),
    frame: vi.fn(),
    paint: vi.fn(),
    group: vi.fn(),
    dispose: vi.fn(),
  } satisfies Underlay;
  const underlay = vi.fn(() => layer);
  const manager = new LazyUnderlay(host, load);
  return { manager, host, load, pending, layer, underlay };
}

const failure = () =>
  new ChartError({
    code: "load-failed",
    phase: "load",
    path: "basemap",
    message: "code unavailable",
  });

describe("a map's lazy underlay", () => {
  it("loads once while maps stay, then forwards frames and both painters", async () => {
    const { manager, host, load, pending, layer, underlay } = harness();
    manager.update(plain);
    expect(load).not.toHaveBeenCalled();
    manager.update(mapped);
    manager.update(mapped);
    manager.frame(mapped, false);
    expect(load).toHaveBeenCalledTimes(1);
    expect(layer.frame).not.toHaveBeenCalled();
    pending[0]!.resolve({ underlay });
    await pending[0]!.promise;
    expect(underlay).toHaveBeenCalledExactlyOnceWith(host);
    expect(host.invalidate).toHaveBeenCalledTimes(1);
    manager.resume();
    expect(layer.resume).toHaveBeenCalledTimes(1);
    manager.frame(mapped, true);
    expect(layer.frame).toHaveBeenCalledExactlyOnceWith(mapped, true);
    const context = {} as CanvasRenderingContext2D;
    manager.paint(context, panel);
    manager.group(panel, "clip");
    expect(layer.paint).toHaveBeenCalledExactlyOnceWith(context, panel);
    expect(layer.group).toHaveBeenCalledExactlyOnceWith(panel, "clip");
    manager.dispose();
    expect(layer.dispose).toHaveBeenCalledTimes(1);
  });

  it.each(["resolve", "reject"] as const)(
    "ignores a late %s after removing maps",
    async (settle) => {
      const { manager, host, pending, underlay } = harness();
      manager.update(mapped);
      manager.update(plain);
      if (settle === "resolve") pending[0]!.resolve({ underlay });
      else pending[0]!.reject(failure());
      await pending[0]!.promise.catch(() => {});
      expect(underlay).not.toHaveBeenCalled();
      expect(host.report).not.toHaveBeenCalled();
      expect(host.invalidate).not.toHaveBeenCalled();
      expect(host.note).toHaveBeenLastCalledWith({});
    },
  );

  it.each([
    ["resolve", "old-first"],
    ["resolve", "new-first"],
    ["reject", "old-first"],
    ["reject", "new-first"],
  ] as const)("ignores the old %s after re-adding maps (%s)", async (settle, order) => {
    const { manager, host, load, pending, underlay } = harness();
    manager.update(mapped);
    manager.update(plain);
    manager.update(mapped);
    expect(load).toHaveBeenCalledTimes(2);
    const old = async () => {
      if (settle === "resolve") pending[0]!.resolve({ underlay });
      else pending[0]!.reject(failure());
      await pending[0]!.promise.catch(() => {});
    };
    if (order === "old-first") {
      await old();
      expect(underlay).not.toHaveBeenCalled();
    }
    pending[1]!.resolve({ underlay });
    await pending[1]!.promise;
    if (order === "new-first") await old();
    expect(underlay).toHaveBeenCalledTimes(1);
    expect(host.report).not.toHaveBeenCalled();
    expect(host.invalidate).toHaveBeenCalledTimes(1);
  });

  it.each(["resolve", "reject"] as const)("ignores a late %s after destruction", async (settle) => {
    const { manager, host, pending, underlay } = harness();
    manager.update(mapped);
    manager.dispose();
    if (settle === "resolve") pending[0]!.resolve({ underlay });
    else pending[0]!.reject(failure());
    await pending[0]!.promise.catch(() => {});
    manager.update(mapped);
    expect(underlay).not.toHaveBeenCalled();
    expect(host.report).not.toHaveBeenCalled();
    expect(host.invalidate).not.toHaveBeenCalled();
  });

  it("reports a failed import once at basemap until maps are removed and re-added", async () => {
    const { manager, host, load, pending } = harness();
    manager.update(mapped);
    const error = failure();
    pending[0]!.reject(error);
    await pending[0]!.promise.catch(() => {});
    manager.update(mapped);
    manager.frame(mapped, false);
    expect(load).toHaveBeenCalledTimes(1);
    expect(host.report).toHaveBeenCalledExactlyOnceWith(error);
    expect(error.path).toBe("basemap");
    manager.update(plain);
    manager.update(mapped);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("disposes a loaded layer and clears its notes before a removed map can paint", async () => {
    const { manager, host, pending, layer, underlay } = harness();
    manager.update(mapped);
    pending[0]!.resolve({ underlay });
    await pending[0]!.promise;
    manager.update(plain);
    expect(layer.dispose).toHaveBeenCalledTimes(1);
    expect(host.note).toHaveBeenLastCalledWith({});
    manager.frame(plain, false);
    manager.paint({} as CanvasRenderingContext2D, panel);
    expect(manager.group(panel, "clip")).toBeUndefined();
    expect(layer.frame).not.toHaveBeenCalled();
    expect(layer.paint).not.toHaveBeenCalled();
    expect(layer.group).not.toHaveBeenCalled();
    manager.dispose();
    expect(layer.dispose).toHaveBeenCalledTimes(1);
  });
});
