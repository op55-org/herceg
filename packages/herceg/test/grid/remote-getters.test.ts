// Answers and errors whose own getters throw, change what they give, or
// change the model, as remote grids and pivots read them: every request
// settles, and every snapshot opened is released once.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { memorySource } from "../../src/grid/memory.ts";
import type { PivotWindow } from "../../src/grid/pivot-source.ts";
import { createRemoteGridModel } from "../../src/grid/remote.ts";
import { createRemotePivotModel } from "../../src/grid/remote-pivot.ts";
import { type GridSource, GridSourceError, type RowsWindow } from "../../src/grid/source.ts";

type Answer = RowsWindow | PivotWindow;

const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

const unhandled: unknown[] = [];
const hear = (error: unknown) => unhandled.push(error);
beforeEach(() => {
  process.on("unhandledRejection", hear);
});
afterEach(async () => {
  await settle();
  process.off("unhandledRejection", hear);
  expect(unhandled.splice(0)).toEqual([]);
});

/** `object` with `get` for its property `name`. */
const getting = <T extends object>(object: T, name: string, get: () => unknown): T =>
  Object.defineProperty(object, name, { enumerable: true, configurable: true, get });

const PIVOT = { by: ["id"], across: "kind", aggregate: [{ op: "count", as: "n" }] } as const;

describe.each(["records", "pivot"] as const)("remote %s", (kind) => {
  /** The property of an answer that holds its rows. */
  const HELD = kind === "records" ? "columns" : "rows";

  /**
   * A model of two rows, a block each, whose answers `change` replaces
   * (`at` counts them), and the snapshots its source opened and released.
   */
  function remote(change: (answer: Answer, at: number) => Answer | Promise<Answer>) {
    const memory = memorySource(table({ id: [1, 2], kind: category(["A", "A"]) }), { key: "id" });
    const opened: string[] = [];
    const released: string[] = [];
    let at = 0;
    const answered = async <A extends Answer>(snapshot: string | null, answer: Promise<A>) => {
      const given = await answer;
      if (snapshot === null) opened.push(given.snapshot);
      return change({ ...given }, at++) as Promise<A>;
    };
    const source: GridSource = {
      schema: memory.schema,
      rows: (request, signal) => answered(request.snapshot, memory.rows(request, signal)),
      pivot: (request, signal) => answered(request.snapshot, memory.pivot(request, signal)),
      release: (snapshot) => {
        released.push(snapshot);
      },
    };
    const settings = { source, blockSize: 1, settleDelay: 0 };
    const model =
      kind === "records"
        ? createRemoteGridModel({ ...settings, columns: [{ field: "id" }] })
        : createRemotePivotModel({ ...settings, query: { pivot: PIVOT } });
    model.setViewport(400, 56);
    /** Another query, of the second row alone. */
    const ask = () => {
      const filter = [">", ["field", "id"], 1] as const;
      model.setQuery((kind === "records" ? { filter } : { filter, pivot: PIVOT }) as never);
    };
    /** Disposes of the model: every snapshot opened is then released, once. */
    const close = async () => {
      await settle();
      expect(model.status.loading).toBe(0);
      model.dispose();
      await settle();
      expect(model.status.loading).toBe(0);
      expect([...released].sort()).toEqual([...opened].sort());
    };
    return { model, ask, close, opened, released };
  }

  it("fail a first answer whose snapshot cannot be read, and ask again on retry", async () => {
    const { model, released } = remote((answer, at) =>
      at > 0
        ? answer
        : getting(answer, "snapshot", () => {
            throw new Error("no snapshot");
          }),
    );
    await settle();
    expect(model.status).toMatchObject({ loading: 0, failed: 1, starting: false });
    expect(model.status.error!.message).toBe("no snapshot");
    // It never could be read: there is nothing to release.
    expect(released).toEqual([]);
    model.retry();
    await settle();
    expect(model.status).toMatchObject({ loading: 0, failed: 0, blocks: 2, error: null });
    model.dispose();
  });

  it("read a later answer's snapshot only to check it", async () => {
    // As often as the check of a window reads it.
    const enough = kind === "records" ? 4 : 3;
    for (let readable = 0; readable <= enough; readable++) {
      const { model, close } = remote((answer, at) => {
        const { snapshot } = answer;
        let reads = 0;
        return at !== 1
          ? answer
          : getting(answer, "snapshot", () => {
              if (reads++ >= readable) throw new Error("read again");
              return snapshot;
            });
      });
      await settle();
      const loaded = readable === enough;
      expect(model.status).toMatchObject({ loading: 0, failed: loaded ? 0 : 1 });
      expect(model.status.blocks).toBe(loaded ? 2 : 1);
      await close();
    }
  });

  it.each(["gives another", "throws"])(
    "release the snapshot first read of an answer that disposes of the model, though it then %s",
    async (then) => {
      for (let last = 1; last <= 5; last++) {
        const { model, close, opened } = remote((answer, at) => {
          const { snapshot } = answer;
          let reads = 0;
          return at !== 2
            ? answer
            : getting(answer, "snapshot", () => {
                if (++reads === last) model.dispose();
                if (reads <= last) return snapshot;
                if (then === "throws") throw new Error("read again");
                return opened[0];
              });
        });
        await settle();
        expect(model.status.blocks).toBe(2);
        model.refresh();
        await close();
        expect(opened).toHaveLength(2);
      }
    },
  );

  describe.each(["disposes of the model", "sets a query"])("whose getter %s", (what) => {
    const act = ({ model, ask }: Pick<ReturnType<typeof remote>, "model" | "ask">) =>
      what === "sets a query" ? ask() : model.dispose();
    /** After it: nothing of the old query is left, and the new one's row shows. */
    const settled = async ({ model, close }: ReturnType<typeof remote>) => {
      await settle();
      expect(model.status).toMatchObject({ loading: 0, error: null, failed: 0 });
      if (what === "sets a query")
        expect(model.status).toMatchObject({ blocks: 1, starting: false });
      await close();
    };

    it("drop a first answer", async () => {
      for (const name of [HELD, "snapshot", "total", "length"]) {
        let acted = false;
        const made = remote((answer, at) => {
          const value = (answer as unknown as Record<string, unknown>)[name];
          return at > 0
            ? answer
            : getting(answer, name, () => {
                if (!acted) {
                  acted = true;
                  act(made);
                }
                return value;
              });
        });
        await settle();
        expect(acted).toBe(true);
        await settled(made);
      }
    });

    it.each([
      ["an error thrown by an answer", "message", () => new Error()],
      ["an error the source refuses with", "message", () => new Error()],
      ["a source's own error", "code", () => new GridSourceError("snapshot-expired", "gone")],
      ["a source's own error's words", "message", () => new GridSourceError("unavailable", "")],
    ])("say nothing of %s", async (where, name, make) => {
      let acted = false;
      const made = remote((answer, at) => {
        if (at > 0) return answer;
        const fail = () => {
          throw getting(make(), name, () => {
            if (!acted) {
              acted = true;
              act(made);
            }
            return name === "code" ? "snapshot-expired" : "inner";
          });
        };
        return where === "an error thrown by an answer" ? getting(answer, HELD, fail) : fail();
      });
      await settle();
      expect(acted).toBe(true);
      // One refused outright opened a snapshot the grid never heard of.
      if (where !== "an error thrown by an answer") made.released.push(made.opened[0]!);
      await settled(made);
    });
  });

  it.each([
    ["message", () => new Error()],
    ["message", () => new GridSourceError("unavailable", "")],
    ["code", () => new GridSourceError("unavailable", "")],
  ])("fail plainly where an error's %s cannot be read", async (name, make) => {
    const { model } = remote((answer, at) => {
      if (at > 0) return answer;
      throw getting(make(), name, () => {
        throw new Error("no words");
      });
    });
    await settle();
    expect(model.status).toMatchObject({ loading: 0, failed: 1, starting: false });
    expect(model.status.error).toMatchObject({
      code: "unavailable",
      message: "The source failed",
    });
    model.retry();
    await settle();
    expect(model.status).toMatchObject({ loading: 0, failed: 0, blocks: 2, error: null });
    model.dispose();
  });
});

it("follow no located record whose getter sets a query", async () => {
  const ids = Array.from({ length: 40 }, (_, i) => i);
  const host = category(ids.map((id) => ["a", "b"][id % 2]!));
  const memory = memorySource(table({ id: ids, host }), { key: "id" });
  let change = () => {};
  const model = createRemoteGridModel({
    source: {
      schema: memory.schema,
      rows: (request, signal) => memory.rows(request, signal),
      locate: async (request, signal) => {
        const result = await memory.locate(request, signal);
        const { address } = result;
        return getting({ ...result }, "address", () => {
          change();
          return address;
        });
      },
    },
    columns: [{ field: "id" }, { field: "host" }],
  });
  model.setViewport(400, 200);
  await settle();
  model.focusCell(5, "id");
  change = () => {
    change = () => {};
    // The record is not among these rows.
    model.setQuery({ filter: [">", ["field", "id"], 30] });
  };
  model.setQuery({ group: { by: ["host"], aggregate: [] } });
  await settle();
  expect(model.rowCount).toBe(9);
  expect(model.focus!.rowIndex).toBe(-1);
  model.dispose();
});
