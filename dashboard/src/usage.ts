// How the Stats and Insights pages read the priced rows /v2 answers with: by model, by bucket and in
// bands. Every row carries its own cost, and null where the price table names no such model.

import type { Schemas } from "./api";
import { type Band, type Row, SERIES } from "./components/charts";
import { cost } from "./format";

export type Priced = Pick<
  Schemas["PricedBucket"],
  "provider" | "model" | "prompts" | "inputTokens" | "outputTokens" | "cacheWriteTokens" | "cacheReadTokens" | "cost"
>;

export interface Totals {
  prompts: number;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
}

export const totalled = (rows: readonly Totals[]): Totals =>
  rows.reduce(
    (sum, row) => ({
      prompts: sum.prompts + row.prompts,
      inputTokens: sum.inputTokens + row.inputTokens,
      outputTokens: sum.outputTokens + row.outputTokens,
      cacheWriteTokens: sum.cacheWriteTokens + row.cacheWriteTokens,
      cacheReadTokens: sum.cacheReadTokens + row.cacheReadTokens,
    }),
    { prompts: 0, inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 },
  );

export const counted = (row: Totals): number =>
  row.inputTokens + row.outputTokens + row.cacheWriteTokens + row.cacheReadTokens;

export const cacheHit = (row: Totals): number => {
  const read = row.inputTokens + row.cacheReadTokens;
  return read === 0 ? 0 : row.cacheReadTokens / read;
};

export const spent = (rows: readonly Priced[]): number => rows.reduce((sum, row) => sum + (row.cost ?? 0), 0);

// A sum over rows some of which are unpriced: the priced part, marked as a floor.
export const pricedSum = (rows: readonly Priced[]): string => {
  const priced = rows.filter((row) => row.cost !== null).length;
  if (priced === 0) return "unpriced";
  return cost(spent(rows), priced < rows.length);
};

const keyOf = (row: Priced): string => `${row.provider} ${row.model}`;

// One row per model, costliest first.
export const byModel = (rows: readonly Priced[]): Priced[] => {
  const grouped = new Map<string, Priced>();
  for (const row of rows) {
    const held = grouped.get(keyOf(row));
    grouped.set(
      keyOf(row),
      held === undefined
        ? { ...row }
        : {
            ...held,
            ...totalled([held, row]),
            cost: held.cost === null || row.cost === null ? null : held.cost + row.cost,
          },
    );
  }
  return [...grouped.values()].sort(
    (left, right) => (right.cost ?? 0) - (left.cost ?? 0) || counted(right) - counted(left),
  );
};

export const modelLabel = (model: string): string => {
  if (!model.startsWith("claude-")) return model;
  const [family, ...version] = model
    .slice("claude-".length)
    .replace(/-\d{8}$/, "")
    .split("-");
  if (!family) return model;
  const name = `${family.charAt(0).toUpperCase()}${family.slice(1)}`;
  return version.length === 0 ? name : `${name} ${version.join(".")}`;
};

type Bucketed = Priced & { bucket: string };

export const within = <T extends Bucketed>(rows: readonly T[], from: string, to: string): T[] =>
  rows.filter((row) => row.bucket >= from && row.bucket <= to);

export const inBucket = <T extends Bucketed>(rows: readonly T[], bucket: string): T[] =>
  rows.filter((row) => row.bucket === bucket);

// The three costliest models get a band each and the rest fold into Other, so a fifth model never
// takes a colour of its own.
export const bandsOf = (models: readonly Priced[]): Band[] => {
  const top = models.slice(0, 3).map((model, index) => ({
    key: keyOf(model),
    label: modelLabel(model.model),
    color: SERIES[index] ?? "var(--s1)",
  }));
  return models.length <= 3 ? top : [...top, { key: "other", label: "Other", color: SERIES[3] ?? "var(--s4)" }];
};

export const bandOf = (bands: Band[], row: Priced): Band | undefined =>
  bands.find((band) => band.key === keyOf(row)) ?? bands.find((band) => band.key === "other");

export const bandCost = (band: Band, bands: Band[], rows: readonly Priced[]): number =>
  spent(rows.filter((row) => bandOf(bands, row) === band));

export const costRows = (rows: readonly Bucketed[], buckets: string[], bands: Band[]): Row[] =>
  buckets.map((bucket) => ({
    bucket,
    ...Object.fromEntries(bands.map((band) => [band.key, bandCost(band, bands, inBucket(rows, bucket))])),
  }));

// The months between the first a rollup holds and this one, so a month with nothing in it still
// takes its place on the axis.
export const monthsBetween = (first: string, last: string): string[] => {
  if (first === "" || first > last) return [];
  const months: string[] = [];
  const at = new Date(`${first}-01T00:00:00Z`);
  for (;;) {
    const month = at.toISOString().slice(0, 7);
    months.push(month);
    if (month >= last) return months;
    at.setUTCMonth(at.getUTCMonth() + 1);
  }
};
