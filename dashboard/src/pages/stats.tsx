import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { type Band, Donut, Legend, MiniBars, StackedArea, StackedBars, Tile } from "@/components/app/charts";
import { Blank, Facts, Loading, Panel, Problem } from "@/components/app/parts";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, type Schemas, settled } from "@/lib/api.ts";
import { dollars, labelled, money, percent, tokens } from "@/lib/format.ts";
import { daysInRange } from "@/lib/range.ts";
import { one } from "@/lib/search-params.ts";
import {
  bandCost,
  bandOf,
  bandsOf,
  byModel,
  costRows,
  inBucket,
  modelLabel,
  type Priced,
  pricedSum,
  spent,
  within,
} from "@/usage.ts";
import { cacheHit, countedTokens, totalled } from "../../../src/usage";

const relative = (current: number, baseline: number): number | null =>
  baseline === 0 ? null : (current - baseline) / baseline;
const asPercent = (change: number): string => `${(change * 100).toFixed(0)}%`;
const asPoints = (change: number): string => `${(change * 100).toFixed(1)}pt`;

const Trend = ({
  change,
  against,
  size,
}: {
  change: number | null;
  against: string;
  size: (n: number) => string;
}): ReactNode => {
  if (change === null) return <span className="text-faint">nothing earlier to compare</span>;
  const rising = change >= 0;
  return (
    <span className="text-faint">
      <span
        className="tint rounded-full px-1.5"
        style={{ "--c": rising ? "var(--fabric-chart-2)" : "var(--fabric-good)" } as React.CSSProperties}
      >
        {rising ? "▲" : "▼"} {size(Math.abs(change))}
      </span>{" "}
      {against}
    </span>
  );
};

const SplitTable = ({
  heading,
  field,
  splits,
  names,
}: {
  heading: string;
  field: Schemas["PricedSplit"]["field"];
  splits: Schemas["PricedSplit"][];
  names?: Schemas["LabelEntry"][];
}) => {
  const grouped = new Map<string, Schemas["PricedSplit"][]>();
  for (const row of splits.filter((split) => split.field === field))
    grouped.set(row.value, [...(grouped.get(row.value) ?? []), row]);
  const rows = [...grouped.entries()]
    .map(([value, entries]) => ({ value, entries, all: totalled(entries) }))
    .sort((left, right) => countedTokens(right.all) - countedTokens(left.all));
  return (
    <table className="w-full text-sm">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>{heading}</TableHead>
          <TableHead className="text-right">Tokens</TableHead>
          <TableHead className="text-right">Cost</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.value}>
            <TableCell className="wrap-anywhere">{row.value === "" ? "global" : labelled(names, row.value)}</TableCell>
            <TableCell className="text-right tabular-nums">{tokens(countedTokens(row.all))}</TableCell>
            <TableCell className="text-right tabular-nums">{pricedSum(row.entries)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </table>
  );
};

const Unpriced = ({ models }: { models: Priced[] }) => {
  const missing = models.filter((model) => model.cost === null);
  if (missing.length === 0) return null;
  const single = missing.length === 1;
  return (
    <p className="tint rounded-md px-3 py-2 text-sm [--c:var(--fabric-warn)]">
      {tokens(missing.reduce((sum, model) => sum + countedTokens(model), 0))} tokens carry no price:{" "}
      {missing.map((model) => model.model).join(", ")} {single ? "has" : "have"} no entry in the price table, so{" "}
      {single ? "its" : "their"} tokens are counted and {single ? "its" : "their"} cost is left out rather than guessed.
    </p>
  );
};

// What the usage cost: five tiles against the week before, then the time charts, which share one
// range: drag across any of them to zoom, and the range rides the address.
export function StatsPage() {
  const stats = useQuery({
    queryKey: ["stats"],
    queryFn: ({ signal }) => settled(api.GET("/api/v2/stats", { signal })),
  });
  const labels = useQuery({
    queryKey: ["labels"],
    queryFn: ({ signal }) => settled(api.GET("/api/v2/labels", { signal })),
  });
  const search = useSearch({ from: "/stats" });
  const navigate = useNavigate({ from: "/stats" });
  if (stats.error) return <Problem error={stats.error} what="The stats" retry={() => void stats.refetch()} />;
  if (stats.data === undefined) return <Loading />;
  const { windows, usage, splits, sessions } = stats.data;
  const { month, week, prior } = windows;
  if (usage.length === 0) {
    return (
      <div className="grid gap-5">
        <PageHeader title="Stats" />
        <Blank
          title="No usage is recorded yet."
          hint="A session reports the tokens it spent as it runs, and the first reading fills this page."
        />
      </div>
    );
  }
  const today = month.to;
  const weekDays = week.days.length;
  const monthModels = byModel(usage);
  const bands: Band[] = bandsOf(monthModels);
  const monthCost = spent(monthModels);
  const todayRows = inBucket(usage, today);
  const todayCounts = totalled(todayRows);
  const todayCost = spent(todayRows);
  const weekRows = within(usage, week.from, week.to);
  const weekCounts = totalled(weekRows);
  const weekCost = spent(weekRows);
  const weekHit = cacheHit(weekCounts);
  const priorRows = within(usage, prior.from, prior.to);
  const priorCost = spent(priorRows);
  const priorHit = cacheHit(totalled(priorRows));
  const sessionsIn = (from: string, to: string): number =>
    sessions.filter((entry) => from <= entry.day && entry.day <= to).reduce((sum, entry) => sum + entry.sessions, 0);
  const sessionsToday = sessionsIn(today, today);
  const sessionsWeek = sessionsIn(week.from, week.to);
  const [from, to] = [one(search.from), one(search.to)];
  const shown = daysInRange(month.days, from, to);
  const zoomed = shown.length < month.days.length;
  const shownRows = within(usage, shown[0] ?? "", shown.at(-1) ?? "");
  const peak = shown
    .map((day) => ({ day, cost: spent(inBucket(usage, day)) }))
    .reduce((best, entry) => (entry.cost > best.cost ? entry : best), { cost: 0, day: today });
  const perDay = (pick: (row: Priced) => number) =>
    shown.map((bucket) => ({ bucket, value: inBucket(shownRows, bucket).reduce((sum, row) => sum + pick(row), 0) }));
  const zoom = (range: { from: string; to: string }): void =>
    void navigate({ search: (old) => ({ ...old, ...range }), replace: true });
  const perPrompt = weekCounts.prompts === 0 ? null : weekCost / weekCounts.prompts;
  const perSession = sessionsWeek === 0 ? null : weekCost / sessionsWeek;
  const ratio = weekCounts.inputTokens === 0 ? null : weekCounts.outputTokens / weekCounts.inputTokens;
  return (
    <div className="grid gap-6">
      <PageHeader title="Stats">
        <span className="text-sm text-muted-foreground">
          {month.from} to {month.to}
        </span>
      </PageHeader>
      <div className="stat-row grid gap-4">
        <Tile
          label="Cost today"
          value={money(todayCost)}
          note={
            <Trend change={relative(todayCost, weekCost / weekDays)} against="vs the 7-day average" size={asPercent} />
          }
        />
        <Tile
          label={`Cost · ${weekDays} days`}
          value={money(weekCost)}
          note={<Trend change={relative(weekCost, priorCost)} against="vs the week before" size={asPercent} />}
        />
        <Tile
          label="Tokens today"
          value={tokens(todayCounts.inputTokens)}
          note={
            <span className="text-faint">
              in · {tokens(todayCounts.outputTokens)} out · {tokens(todayCounts.cacheReadTokens)} cached
            </span>
          }
        />
        <Tile
          label="Cache hit · 7 days"
          value={percent(weekHit, 0)}
          note={
            <Trend change={priorHit === 0 ? null : weekHit - priorHit} against="vs the week before" size={asPoints} />
          }
        />
        <Tile
          label="Sessions today"
          value={String(sessionsToday)}
          note={
            <Trend
              change={relative(sessionsToday, sessionsWeek / weekDays)}
              against="vs the 7-day average"
              size={asPercent}
            />
          }
        />
      </div>
      <Unpriced models={monthModels} />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span>
          Showing {shown[0]} to {shown.at(-1)}
        </span>
        <span className="text-muted-foreground">Drag across a time chart to zoom every time chart to those days.</span>
        {zoomed && (
          <Button size="sm" variant="secondary" render={<Link to="/stats" search={{}} replace />} nativeButton={false}>
            Reset the range
          </Button>
        )}
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="Cost per day" description={`${shown.length} days · peak ${peak.day}, ${money(peak.cost)}`}>
          <Legend bands={bands} />
          <StackedBars
            rows={costRows(shownRows, shown, bands)}
            bands={bands}
            format={money}
            label="Cost per day, stacked by model"
            onZoom={zoom}
          />
        </Panel>
        <Panel title="Cost over time" description="stacked by model">
          <Legend bands={bands} />
          <StackedArea
            rows={costRows(shownRows, shown, bands)}
            bands={bands}
            format={money}
            label="Cost over the range, stacked by model"
            onZoom={zoom}
          />
        </Panel>
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        {(
          [
            ["Tokens in", "fresh input, without cache reads", (row: Priced) => row.inputTokens],
            ["Tokens out", "what the models wrote", (row: Priced) => row.outputTokens],
            ["Cache reads", "priced at a tenth of fresh input", (row: Priced) => row.cacheReadTokens],
          ] as const
        ).map(([title, foot, pick]) => {
          const rows = perDay(pick);
          return (
            <Panel key={title} title={title} description={foot}>
              <p className="text-2xl font-title tabular-nums">{tokens(rows.at(-1)?.value ?? 0)}</p>
              <MiniBars rows={rows} format={tokens} label={`${title} per day`} onZoom={zoom} />
            </Panel>
          );
        })}
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <Panel title="Model mix" description="30 days, by cost">
          <Donut
            slices={bands.map((band) => ({ ...band, value: bandCost(band, bands, monthModels) }))}
            hero={dollars(monthCost)}
            sub="30 days"
            label="Model mix by cost over 30 days"
            format={money}
          />
          <table className="w-full text-sm">
            <TableBody>
              {monthModels.map((model) => (
                <TableRow key={`${model.provider} ${model.model}`}>
                  <TableCell>
                    <i
                      className="mr-2 inline-block size-2.5 rounded-full"
                      style={{ background: bandOf(bands, model)?.color }}
                    />
                    {modelLabel(model.model)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{tokens(countedTokens(model))}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {model.cost === null ? "unpriced" : dollars(model.cost)}
                  </TableCell>
                  <TableCell className="text-right text-faint tabular-nums">
                    {model.cost === null || monthCost === 0 ? "—" : percent(model.cost / monthCost, 0)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </table>
        </Panel>
        <Panel title="Efficiency" description={`${weekDays} days`}>
          <Facts
            items={[
              { name: "Cost per prompt", value: perPrompt === null ? "—" : money(perPrompt) },
              { name: "Cost per session", value: perSession === null ? "—" : money(perSession) },
              {
                name: "Tokens per prompt",
                value:
                  weekCounts.prompts === 0
                    ? "—"
                    : tokens(Math.round((weekCounts.inputTokens + weekCounts.outputTokens) / weekCounts.prompts)),
              },
              { name: "Output per input", value: ratio === null ? "—" : `1 : ${(1 / ratio).toFixed(0)}` },
              { name: "Cache hit", value: percent(weekHit, 1) },
            ]}
          />
        </Panel>
        <Panel title="By account" description="30 days">
          <SplitTable heading="Account" field="account" splits={splits} names={labels.data?.accounts} />
        </Panel>
        <Panel title="By host" description="30 days">
          <SplitTable heading="Host" field="host" splits={splits} names={labels.data?.hosts} />
        </Panel>
        <Panel title="By repo" description="30 days">
          <SplitTable heading="Repo" field="repo" splits={splits} />
        </Panel>
      </div>
    </div>
  );
}
