// How the Stats and Insights pages read the priced rows /v2 answers with: by model, by bucket and in
// bands. Every row carries its own cost, and null where the price table names no such model. The
// token arithmetic is src/usage's, the same the connector's usage tools run.

import { countedTokens, totalled } from "../../src/usage";
import { type Band, type Row, SERIES } from "./components/app/charts.tsx";
import type { Schemas } from "./lib/api.ts";
import { cost } from "./lib/format.ts";

export type Priced = Pick<
  Schemas["PricedBucket"],
  "provider" | "model" | "prompts" | "inputTokens" | "outputTokens" | "cacheWriteTokens" | "cacheReadTokens" | "cost"
>;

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
    (left, right) => (right.cost ?? 0) - (left.cost ?? 0) || countedTokens(right) - countedTokens(left),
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
    color: SERIES[index] ?? "var(--chart-1)",
  }));
  return models.length <= 3 ? top : [...top, { key: "other", label: "Other", color: SERIES[3] ?? "var(--chart-4)" }];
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
