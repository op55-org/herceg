<!--
@component
A custom mark: `draw` places shapes with the chart's scales, without `data` or over the fields of `data`.

@experimental
-->
<script lang="ts" generics="T = undefined">
  import {
    type ChartMark,
    type CustomDataOptions,
    type CustomOptions,
    custom,
    type MarkData,
    type Schema,
  } from "herceg";
  import { awaitsData } from "herceg/internal";
  import { untrack } from "svelte";
  import { canonical, idOf } from "./chart.js";
  import {
    built,
    type CustomCalls,
    type CustomProps,
    heldCustoms,
    panelled,
    partAnchor,
    plain,
  } from "./marks.svelte.js";

  const props: CustomProps<T> = $props();
  const { data, draw, ...options } = $derived(props);
  const inPanel = panelled("Custom");
  /** The `draw` and `pointText` given now. */
  const latest = () =>
    ({ draw, pointText: (options as Partial<CustomCalls>).pointText }) as CustomCalls;
  // The component keeps its mark while its props but `draw` and `pointText`
  // are the same (as `canonical` writes them), so a new `draw` keeps a
  // transition playing: the mark calls what it holds, which the chart gives
  // the latest once it takes an update (chart.ts, `install`).
  let kept: { key: string; mark: ChartMark } | undefined;
  const mark = $derived.by(() => {
    if (awaitsData(props)) return undefined;
    return built(() => {
      const { pointText, ...others } = inPanel(plain(options)) as Partial<CustomCalls>;
      // A pointText given or not is another mark: without one, values are written as axes write them.
      const key = canonical({
        ...others,
        // Rows added to an array make another mark.
        data: data && [idOf(data), Array.isArray(data) && data.length],
        pointText: pointText !== undefined,
      });
      if (kept?.key === key) return kept.mark;
      const calls = untrack(latest);
      const own: CustomDataOptions<Schema> = {
        ...(others as Omit<CustomDataOptions<Schema>, keyof CustomCalls>),
        draw: (context) => calls.draw(context),
        ...(pointText && { pointText: (...args) => calls.pointText!(...args) }),
      };
      const made = data
        ? untrack(() => custom(data as MarkData, own as never))
        : custom(own as unknown as CustomOptions);
      heldCustoms.set(made, { calls, latest });
      kept = { key, mark: made };
      return made;
    });
  });
  // The chart reads `draw` and `pointText` with the mark, so that a new one updates it.
  const anchor = partAnchor("Custom", (node) => ({
    node,
    get mark() {
      latest();
      return mark;
    },
  }));
</script>

<template {@attach anchor}></template>
