import { describe, expect, it } from "vitest";
import { facesLoaded, measurer, onFacesLoaded, roughText } from "../../src/dom/measurers.ts";
import type { MeasuringContext } from "../../src/layout/text.ts";

/** A document whose canvases measure a line as wide as its length, with the page's `fonts`. */
function page(canvas = true, fonts?: PageFaces) {
  const contexts: MeasuringContext[] = [];
  const document = {
    fonts,
    createElement: () => ({
      getContext: () => {
        if (!canvas) return null;
        const context: MeasuringContext = {
          font: "",
          measureText: (text) => ({
            width: text.length,
            actualBoundingBoxAscent: 0,
            fontBoundingBoxAscent: 0,
            fontBoundingBoxDescent: 0,
          }),
        };
        contexts.push(context);
        return context;
      },
    }),
  } as unknown as Document;
  return { document, contexts };
}

/** The page's font loading: a batch begins, and has loaded; `watched` counts who waits for one. */
class PageFaces extends EventTarget {
  status = "loaded";
  ready: Promise<unknown> = Promise.resolve();
  watched = 0;
  #loaded = () => {};
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>) {
    this.watched++;
    super.addEventListener(...args);
  }
  /** Begins a batch, and sends the event telling of it. */
  begin() {
    this.status = "loading";
    this.ready = new Promise<void>((resolve) => {
      this.#loaded = resolve;
    });
    this.dispatchEvent(new Event("loading"));
  }
  async end() {
    this.status = "loaded";
    this.#loaded();
    await this.ready;
  }
}

describe("each document's measurer", () => {
  it("is made again, with charts told, when faces load in the document", () => {
    const { document, contexts } = page();
    const measure = measurer(document);
    let told = 0;
    const stop = onFacesLoaded(document, () => told++);
    facesLoaded(document);
    expect(told).toBe(1);
    const again = measurer(document);
    expect(again).not.toBe(measure);
    expect(again.context).toBe(contexts[1]);
    stop();
    facesLoaded(document);
    expect(told).toBe(1);
  });

  it("lasts until the page's batch of faces has loaded, the one on its way as it is made too", async () => {
    const fonts = new PageFaces();
    const { document } = page(true, fonts);
    // The first chart mounts once the event for the batch has been sent.
    fonts.begin();
    let told = 0;
    onFacesLoaded(document, () => told++);
    const early = measurer(document);
    await fonts.end();
    expect(told).toBe(1);
    const next = measurer(document);
    expect(next).not.toBe(early);
    fonts.begin();
    expect(measurer(document)).toBe(next);
    await fonts.end();
    expect(told).toBe(2);
    // With nothing measured since, further batches are not waited for.
    fonts.begin();
    await fonts.end();
    expect([told, fonts.watched]).toEqual([2, 1]);
  });

  it("estimates where the document has no canvas to measure with", () => {
    expect(measurer(page(false).document)).toBe(roughText);
  });
});
