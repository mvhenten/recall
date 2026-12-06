// How the Stats and Insights pages price and band the token readings /v2/stats answers. Every
// figure is priced off src/usage, the one table the connector's usage tools price off too.

import type { ModelBucket, ModelTotals } from "../../src/model";
import { costOf, keyOf, pricedIn, spent } from "../../src/usage";
import { type Band, type Row, SERIES } from "./components/charts";
import { money } from "./format";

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

export const within = (rows: ModelBucket[], from: string, to: string): ModelBucket[] =>
  rows.filter((row) => row.bucket >= from && row.bucket <= to);

export const inBucket = (rows: ModelBucket[], bucket: string): ModelBucket[] =>
  rows.filter((row) => row.bucket === bucket);

// The three costliest models get a band each and the rest fold into Other, so a fifth model never
// takes a generated colour.
export const bandsOf = (models: ModelTotals[]): Band[] => {
  const top = models.slice(0, 3).map((model, index) => ({
    key: keyOf(model),
    label: modelLabel(model.model),
    color: SERIES[index] ?? "var(--s1)",
  }));
  return models.length <= 3 ? top : [...top, { key: "other", label: "Other", color: SERIES[3] ?? "var(--s4)" }];
};

export const bandOf = (bands: Band[], totals: ModelTotals): Band | undefined =>
  bands.find((band) => band.key === keyOf(totals)) ?? bands.find((band) => band.key === "other");

export const bandCost = (band: Band, bands: Band[], models: ModelTotals[]): number =>
  models.filter((model) => bandOf(bands, model) === band).reduce((sum, model) => sum + (costOf(model) ?? 0), 0);

export const costRows = (rows: ModelBucket[], buckets: string[], bands: Band[]): Row[] =>
  buckets.map((bucket) => ({
    bucket,
    ...Object.fromEntries(bands.map((band) => [band.key, bandCost(band, bands, inBucket(rows, bucket))])),
  }));

export const totalCost = (models: ModelTotals[]): string => {
  const priced = pricedIn(models);
  if (priced === 0) return "unpriced";
  return priced === models.length ? money(spent(models)) : `≈ ${money(spent(models))}`;
};
