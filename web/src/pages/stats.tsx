import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  type DayWindow,
  type ModelBucket,
  USAGE_CHART_DAYS,
  USAGE_MONTH_DAYS,
  USAGE_WEEK_DAYS,
  usageDay,
} from "../../../src/model";
import { byModel, cacheHit, costOf, countedTokens, priceOf, spent, totalled } from "../../../src/usage";
import { api, type Schemas, settled } from "../api";
import { Donut, Legend, MiniBars, StackedArea, StackedBars } from "../components/charts";
import { Callout, EmptyState, Facts, Loading, PageHeader, Panel, Problem } from "../components/parts";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { dollars, labelled, money, percent, tokens } from "../format";
import { bandCost, bandOf, bandsOf, costRows, inBucket, modelLabel, totalCost, within } from "../usage";

const relative = (current: number, baseline: number): number | null =>
  baseline === 0 ? null : (current - baseline) / baseline;

const Trend = ({ change, against, size }: { change: number | null; against: string; size: (n: number) => string }) => {
  if (change === null) return <>nothing earlier to compare</>;
  const rising = change >= 0;
  return (
    <>
      <span className={rising ? "text-warning" : "text-success"}>
        {rising ? "▲" : "▼"} {size(Math.abs(change))}
      </span>{" "}
      {against}
    </>
  );
};

const asPercent = (change: number): string => `${(change * 100).toFixed(0)}%`;
const asPoints = (change: number): string => `${(change * 100).toFixed(1)}pt`;

const Kpi = ({ label, value, note }: { label: string; value: ReactNode; note: ReactNode }) => (
  <div className="grid gap-0.5 rounded-lg border bg-card p-3">
    <span className="text-xs text-muted-foreground">{label}</span>
    <span className="text-xl font-semibold tabular-nums">{value}</span>
    <span className="text-xs text-muted-foreground">{note}</span>
  </div>
);

const SplitTable = ({
  heading,
  field,
  splits,
  names,
}: {
  heading: string;
  field: Schemas["SplitTokens"]["field"];
  splits: Schemas["SplitTokens"][];
  names?: Schemas["LabelEntry"][];
}) => {
  const grouped = new Map<string, Schemas["SplitTokens"][]>();
  for (const row of splits.filter((split) => split.field === field)) {
    grouped.set(row.value, [...(grouped.get(row.value) ?? []), row]);
  }
  const rows = [...grouped.entries()]
    .map(([value, entries]) => ({ value, counts: totalled(entries), entries }))
    .sort((left, right) => countedTokens(right.counts) - countedTokens(left.counts));
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{heading}</TableHead>
          <TableHead className="text-right">Tokens</TableHead>
          <TableHead className="text-right">Cost</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.value}>
            <TableCell className="wrap-anywhere">{row.value === "" ? "global" : labelled(names, row.value)}</TableCell>
            <TableCell className="text-right tabular-nums">{tokens(countedTokens(row.counts))}</TableCell>
            <TableCell className="text-right tabular-nums">{totalCost(row.entries)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

const Unpriced = ({ models }: { models: ModelBucket[] | Schemas["ModelTokens"][] }) => {
  const missing = models.filter((model) => priceOf(model.provider, model.model) === null);
  if (missing.length === 0) return null;
  const counted = missing.reduce((sum, model) => sum + countedTokens(model), 0);
  const one = missing.length === 1;
  return (
    <Callout>
      <strong>{tokens(counted)} tokens carry no price.</strong> {missing.map((model) => model.model).join(", ")}{" "}
      {one ? "has" : "have"} no entry in the price table, so {one ? "its" : "their"} tokens are counted and{" "}
      {one ? "its" : "their"} cost is left out rather than guessed.
    </Callout>
  );
};

// The usage priced: five tiles, cost per day and over the month stacked by model, the model mix,
// the token classes per day, what a prompt and a session cost, and the month split by account,
// host and repo.
export const StatsPage = () => {
  const stats = useQuery({ queryKey: ["stats"], queryFn: () => settled(api.GET("/v2/stats")) });
  const labels = useQuery({ queryKey: ["labels"], queryFn: () => settled(api.GET("/v2/labels")) });
  const error = stats.error ?? labels.error;
  if (error) return <Problem error={error} />;
  if (stats.data === undefined) return <Loading />;
  const { windows, usage, splits, sessions } = stats.data;
  const { month, fortnight, week, prior } = windows;
  const meta = `${month.from} → ${month.to}`;
  if (usage.length === 0) {
    return (
      <>
        <PageHeader title="Stats" meta={meta} />
        <EmptyState
          headline="No usage is recorded yet."
          hint="A session reports the tokens it spent as it runs, and the first delta fills this page."
        />
      </>
    );
  }
  const today = usageDay(Date.now());
  const monthModels = byModel(usage);
  const bands = bandsOf(monthModels);
  const monthCost = spent(monthModels);
  const todayRows = inBucket(usage, today);
  const todayCounts = totalled(todayRows);
  const todayCost = spent(byModel(todayRows));
  const weekRows = within(usage, week.from, week.to);
  const weekCounts = totalled(weekRows);
  const weekCost = spent(byModel(weekRows));
  const weekHit = cacheHit(weekCounts);
  const priorRows = within(usage, prior.from, prior.to);
  const priorCost = spent(byModel(priorRows));
  const priorHit = cacheHit(totalled(priorRows));
  const sessionsIn = (window: Pick<DayWindow, "from" | "to">): number =>
    sessions
      .filter((day) => window.from <= day.day && day.day <= window.to)
      .reduce((sum, day) => sum + day.sessions, 0);
  const sessionsToday = sessionsIn({ from: today, to: today });
  const sessionsWeek = sessionsIn(week);
  const fortnightRows = within(usage, fortnight.from, fortnight.to);
  const peak = fortnight.days
    .map((day) => ({ day, cost: spent(byModel(inBucket(usage, day))) }))
    .reduce((best, entry) => (entry.cost > best.cost ? entry : best), { cost: 0, day: today });
  const perDay = (pick: (row: ModelBucket) => number) =>
    fortnight.days.map((bucket) => ({
      bucket,
      value: inBucket(fortnightRows, bucket).reduce((sum, row) => sum + pick(row), 0),
    }));
  const perPrompt = weekCounts.prompts === 0 ? null : weekCost / weekCounts.prompts;
  const perSession = sessionsWeek === 0 ? null : weekCost / sessionsWeek;
  const ratio = weekCounts.inputTokens === 0 ? null : weekCounts.outputTokens / weekCounts.inputTokens;
  return (
    <>
      <PageHeader title="Stats" meta={meta} />
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Kpi
            label="Cost today"
            value={money(todayCost)}
            note={
              <Trend change={relative(todayCost, weekCost / USAGE_WEEK_DAYS)} against="vs 7d avg" size={asPercent} />
            }
          />
          <Kpi
            label={`Cost · ${USAGE_WEEK_DAYS} days`}
            value={money(weekCost)}
            note={<Trend change={relative(weekCost, priorCost)} against="vs prior 7d" size={asPercent} />}
          />
          <Kpi
            label="Tokens today"
            value={
              <>
                {tokens(todayCounts.inputTokens)} <small className="text-xs font-normal">in</small>
              </>
            }
            note={`${tokens(todayCounts.outputTokens)} out · ${tokens(todayCounts.cacheReadTokens)} cached`}
          />
          <Kpi
            label="Cache hit · 7d"
            value={percent(weekHit, 0)}
            note={<Trend change={priorHit === 0 ? null : weekHit - priorHit} against="vs prior 7d" size={asPoints} />}
          />
          <Kpi
            label="Sessions today"
            value={String(sessionsToday)}
            note={
              <Trend
                change={relative(sessionsToday, sessionsWeek / USAGE_WEEK_DAYS)}
                against="vs 7d avg"
                size={asPercent}
              />
            }
          />
        </div>
        <Unpriced models={monthModels} />
        <div className="grid gap-4 xl:grid-cols-3">
          <Panel title="Cost per day" period={`${USAGE_CHART_DAYS} days`}>
            <Legend bands={bands} />
            <StackedBars
              rows={costRows(fortnightRows, fortnight.days, bands)}
              bands={bands}
              format={money}
              label="Cost per day, stacked by model"
            />
            <p className="text-xs text-muted-foreground">
              list price · peak {peak.day} {money(peak.cost)}
            </p>
          </Panel>
          <Panel title={`Cost · ${USAGE_MONTH_DAYS} days`} period="stacked by model">
            <Legend bands={bands} />
            <StackedArea
              rows={costRows(usage, month.days, bands)}
              bands={bands}
              format={money}
              label="Cost over 30 days, stacked by model"
            />
          </Panel>
          <Panel title="Model mix" period={`${USAGE_MONTH_DAYS} days · by cost`}>
            <Donut
              slices={bands.map((band) => ({ ...band, value: bandCost(band, bands, monthModels) }))}
              hero={dollars(monthCost)}
              sub={`${USAGE_MONTH_DAYS} days`}
              label="Model mix by cost over 30 days"
              format={money}
            />
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Model</TableHead>
                  <TableHead className="text-right">Tokens</TableHead>
                  <TableHead className="text-right">Cost</TableHead>
                  <TableHead className="text-right">Share</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {monthModels.map((model) => {
                  const cost = costOf(model);
                  return (
                    <TableRow key={`${model.provider} ${model.model}`}>
                      <TableCell>
                        <i
                          className="mr-1.5 inline-block size-2.5 rounded-sm"
                          style={{ background: bandOf(bands, model)?.color }}
                        />
                        {modelLabel(model.model)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{tokens(countedTokens(model))}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {cost === null ? "unpriced" : dollars(cost)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {cost === null || monthCost === 0 ? "—" : percent(cost / monthCost, 0)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Panel>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          {(
            [
              [
                "Tokens in",
                "Input tokens per day",
                "fresh input, excluding cache reads",
                (row: ModelBucket) => row.inputTokens,
              ],
              ["Tokens out", "Output tokens per day", "completion tokens", (row: ModelBucket) => row.outputTokens],
              [
                "Cache read",
                "Cache reads per day",
                "priced at a tenth of fresh input",
                (row: ModelBucket) => row.cacheReadTokens,
              ],
            ] as const
          ).map(([title, label, foot, pick]) => {
            const rows = perDay(pick);
            return (
              <Panel key={title} title={title} period={`${USAGE_CHART_DAYS} days`}>
                <p className="text-lg font-semibold tabular-nums">{tokens(rows.at(-1)?.value ?? 0)}</p>
                <MiniBars rows={rows} format={tokens} label={label} />
                <p className="text-xs text-muted-foreground">{foot}</p>
              </Panel>
            );
          })}
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <Panel title="Efficiency" period={`${USAGE_WEEK_DAYS} days`}>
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
          <Panel title="By account" period={`${USAGE_MONTH_DAYS} days`}>
            <SplitTable heading="Account" field="account" splits={splits} names={labels.data?.accounts} />
          </Panel>
          <Panel title="By host" period={`${USAGE_MONTH_DAYS} days`}>
            <SplitTable heading="Host" field="host" splits={splits} names={labels.data?.hosts} />
          </Panel>
        </div>
        <Panel title="By repo" period={`${USAGE_MONTH_DAYS} days`}>
          <SplitTable heading="Repo" field="repo" splits={splits} />
        </Panel>
      </div>
    </>
  );
};
