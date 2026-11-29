import { bar, type ChartConfig, table } from "herceg";

// Answers to five survey questions, stacked to the share of each answer.
const survey = table({
  question: ["Easy to start", "Docs are clear", "Fast enough", "Types help", "Would recommend"],
  disagree: [18, 31, 9, 12, 14],
  neutral: [42, 55, 28, 35, 38],
  agree: [140, 114, 163, 153, 148],
});

export const options = {
  title: "Survey answers",
  marks: [
    bar(survey, {
      x: ["disagree", "neutral", "agree"],
      y: "question",
      stack: "fill",
      labels: { format: { style: "percent" } },
    }),
  ],
  x: { format: { style: "percent" } },
} satisfies ChartConfig;
