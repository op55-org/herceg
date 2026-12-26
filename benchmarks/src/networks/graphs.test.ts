import { describe, expect, it } from "vitest";
import { network } from "./graphs.ts";

describe("benchmark networks", () => {
  it("makes the same links from the same seed, and others from another", () => {
    expect(network("sparse", 2000).hash).toBe(network("sparse", 2000).hash);
    expect(network("dense", 2000).hash).toBe(network("dense", 2000).hash);
    expect(network("dense", 2000, 2).hash).not.toBe(network("dense", 2000).hash);
  });
});
