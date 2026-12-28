// The script HTML output and notebook frames run: a spec the engine refuses,
// or whose first frame fails, says so where the chart goes (page.ts), and
// what is embedded unpacks to what was packed (inflate.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gunzip } from "../inflate.ts";
import { render } from "../page.ts";

let element: HTMLDivElement;

beforeEach(() => {
  element = document.createElement("div");
  element.style.cssText = "width:500px;height:240px";
  document.body.append(element);
});

afterEach(() => element.remove());

/** The families given to specs that name none. */
const none = () => {
  throw new Error("asked for a family");
};
const packed = async (bytes: Uint8Array<ArrayBuffer>) => {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};
const alert = () => element.querySelector<HTMLElement>('[role="alert"]');

describe("charts of Python's HTML", () => {
  it("show a spec the engine refuses in the chart's place, at its size", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const chart = render(element, { marks: [{ type: "line", x: "t", y: "v" }] }, [], none);
    expect(chart).toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
    expect(alert()!.textContent).toMatch(/^Chart could not be rendered\n.*no tables/);
    expect(alert()!.getBoundingClientRect()).toMatchObject({ width: 500, height: 240 });
  });

  it("show a first frame that fails as the chart does", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const chart = render(
      element,
      {
        data: { d: { columns: { t: [0, 1], v: [1, 2], kind: ["a", "b"], g: ["p", "p"] } } },
        marks: [
          { type: "line", x: "t", y: "v", series: "g", style: { by: { field: "kind", map: {} } } },
        ],
      },
      [],
      none,
    );
    // A style map by a field changing within a series: the compiler loads, then refuses.
    await expect(chart!.ready).rejects.toThrow(/changes within series/);
    error.mockRestore();
    expect(alert()!.textContent).toMatch(
      /^Chart could not be rendered\n.*field "kind" changes within series "p"/,
    );
    chart!.destroy();
  });

  it("unpack what browsers and zlib pack", async () => {
    const random = crypto.getRandomValues(new Uint8Array(60_000));
    const text = new TextEncoder().encode("chart.line(x, y); ".repeat(9000));
    const steps = new Uint8Array(new Float64Array(20_000).map((_, i) => Math.round(i / 3)).buffer);
    // Stored blocks, fixed codes, and dynamic ones with long and far matches.
    for (const bytes of [new Uint8Array(0), text.subarray(0, 9), random, text, steps]) {
      const unpacked = gunzip(await packed(bytes));
      expect(unpacked.length).toBe(bytes.length);
      expect(unpacked.every((byte, i) => byte === bytes[i])).toBe(true);
    }
  });

  it("refuse damaged data, and end on it", async () => {
    const bytes = new TextEncoder().encode("chart.line(x, y); ".repeat(200));
    const whole = await packed(bytes);
    // An empty block that is not the last, with nothing after it.
    const endless = Uint8Array.from([31, 139, 8, 0, 0, 0, 0, 0, 0, 19, 0, 0, 0, 255, 255]);
    const cut = whole.subarray(0, whole.length - 9);
    // A code with no end of block, said to hold 2 GB.
    const unending = Uint8Array.from(
      atob("H4sIAAAAAAAAEwXAAQQAAAAAkAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAACAAAAA"),
      (c) => c.charCodeAt(0),
    );
    for (const data of [
      new Uint8Array([...endless, ...new Uint8Array(8)]),
      cut,
      unending,
      whole.with(10, whole[10]! | 6), // a kind of block there is not
      [...whole, ...whole],
    ])
      expect(() => gunzip(new Uint8Array(data))).toThrow("damaged");
    // Any bit changed after the header, but the length's high ones (its memory is taken first).
    for (let bit = 80; bit < (whole.length - 2) * 8; bit++) {
      const changed = whole.slice();
      changed[bit >> 3]! ^= 1 << (bit & 7);
      let length = bytes.length;
      try {
        length = gunzip(changed).length;
      } catch (error) {
        expect((error as Error).message).toContain("damaged");
      }
      expect(length).toBe(bytes.length);
    }
  });
});
