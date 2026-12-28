import { expect, it } from "vitest";
import { cutLongStrokes } from "../../src/render/long-strokes.ts";

it("cuts a long opaque stroke between subpaths, and nothing whose cuts would show", () => {
  const d = "M1 2L3 4L5 6".repeat(700_000);
  const paths = (rest: string) => [
    ...cutLongStrokes(`<g><path d="${d}" ${rest}/></g>`).matchAll(/<path d="([^"]*)" ([^>]*)\/>/g),
  ];
  const cut = paths('fill="none" stroke="#123456" stroke-width="2"');
  expect(cut.map(([, part, rest]) => [part!.slice(0, 4), part!.slice(-4), rest])).toEqual(
    Array(3).fill(["M1 2", "L5 6", 'fill="none" stroke="#123456" stroke-width="2"']),
  );
  expect(cut.map(([, part]) => part).join("") === d).toBe(true);
  // 1.5 million points, which Chrome shows as one path.
  expect(
    cutLongStrokes(`<path d="${d.slice(0, 6e6)}" fill="none" stroke="#123456"/>`),
  ).toHaveLength(6e6 + 41);
  for (const whole of [
    'fill="#123456"',
    'fill="none" stroke="#12345680"',
    'fill="none" stroke="#123456" stroke-opacity="0.5"',
  ])
    expect(paths(whole).length).toBe(1);
});
