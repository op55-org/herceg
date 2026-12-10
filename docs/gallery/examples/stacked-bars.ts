import { bar, type ChartConfig, table } from "herceg";

// Answers to five survey questions, stacked to the share of each answer.
const survey = table({
  question: ["Easy to start", "Docs are clear", "Fast enough", "Types help", "Would recommend"],
  disagree: [18, 31, 9, 12, 14],
  neutral: [42, 55, 28, 35, 38],
  agree: [140, 114, 163, 153, 148],
});

// Normalized shares read as percents by default; format writes percent ticks too.
const percent = { style: "percent" } as const;

export const options = {
  title: "Survey answers",
  marks: [
    bar(survey, {
      x: ["disagree", "neutral", "agree"],
      y: "question",
      stack: "fill",
      labels: { format: percent },
    }),
  ],
  x: { format: percent },
} satisfies ChartConfig;
