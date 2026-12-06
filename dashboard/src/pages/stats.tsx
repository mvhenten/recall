import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { cacheHit, countedTokens, totalled } from "../../../src/usage";
import { api, type Schemas, settled } from "../api";
import { Donut, Legend, MiniBars, StackedArea, StackedBars } from "../components/charts";
import { EmptyState, Facts, Loading, Note, PageHeader, Panel, Problem } from "../components/parts";
import { Card } from "../components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { dollars, labelled, money, percent, tokens } from "../format";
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
} from "../usage";

const relative = (current: number, baseline: number): number | null =>
  baseline === 0 ? null : (current - baseline) / baseline;

const asPercent = (change: number): string => `${(change * 100).toFixed(0)}%`;
const asPoints = (change: number): string => `${(change * 100).toFixed(1)}pt`;

const Trend = ({ change, against, size }: { change: number | null; against: string; size: (n: number) => string }) => {
  if (change === null) return <span className="text-faint">nothing earlier to compare</span>;
  const rising = change >= 0;
  return (
    <span className="text-faint">
      <span
        className="tint rounded-full px-1.5"
        style={{ "--c": rising ? "var(--s2)" : "var(--good)" } as React.CSSProperties}
      >
        {rising ? "▲" : "▼"} {size(Math.abs(change))}
      </span>{" "}
      {against}
    </span>
  );
};

const Tile = ({ label, value, note }: { label: string; value: ReactNode; note: ReactNode }) => (
  <Card className="grid gap-1 p-5">
    <span className="text-[13px] text-muted-foreground">{label}</span>
    <span className="text-[1.65rem] leading-tight font-light tabular-nums">{value}</span>
    <span className="text-xs">{note}</span>
  </Card>
);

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
  for (const row of splits.filter((split) => split.field === field)) {
    grouped.set(row.value, [...(grouped.get(row.value) ?? []), row]);
  }
  const rows = [...grouped.entries()]
    .map(([value, entries]) => ({ value, entries, all: totalled(entries) }))
    .sort((left, right) => countedTokens(right.all) - countedTokens(left.all));
  return (
    <Table>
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
    </Table>
  );
};

const Unpriced = ({ models }: { models: Priced[] }) => {
  const missing = models.filter((model) => model.cost === null);
  if (missing.length === 0) return null;
  const one = missing.length === 1;
  return (
    <Note tone="warn">
      {tokens(missing.reduce((sum, model) => sum + countedTokens(model), 0))} tokens carry no price:{" "}
      {missing.map((model) => model.model).join(", ")} {one ? "has" : "have"} no entry in the price table, so{" "}
      {one ? "its" : "their"} tokens are counted and {one ? "its" : "their"} cost is left out rather than guessed.
    </Note>
  );
};

// What the usage cost: five tiles against the week before, cost per day and over the month by
// model, the token classes, what a prompt and a session cost, and the month split by account,
// host and repo.
export const StatsPage = () => {
  const stats = useQuery({ queryKey: ["stats"], queryFn: () => settled(api.GET("/dashboard/api/v2/stats")) });
  const labels = useQuery({ queryKey: ["labels"], queryFn: () => settled(api.GET("/dashboard/api/v2/labels")) });
  if (stats.error) return <Problem error={stats.error} />;
  if (stats.data === undefined) return <Loading />;
  const { windows, usage, splits, sessions } = stats.data;
  const { month, fortnight, week, prior } = windows;
  const meta = `${month.from} to ${month.to}`;
  if (usage.length === 0) {
    return (
      <>
        <PageHeader title="Stats" description={meta} />
        <Card>
          <EmptyState
            headline="No usage is recorded yet."
            hint="A session reports the tokens it spent as it runs, and the first reading fills this page."
          />
        </Card>
      </>
    );
  }
  const today = month.to;
  const weekDays = week.days.length;
  const monthModels = byModel(usage);
  const bands = bandsOf(monthModels);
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
    sessions.filter((one) => from <= one.day && one.day <= to).reduce((sum, one) => sum + one.sessions, 0);
  const sessionsToday = sessionsIn(today, today);
  const sessionsWeek = sessionsIn(week.from, week.to);
  const fortnightRows = within(usage, fortnight.from, fortnight.to);
  const peak = fortnight.days
    .map((one) => ({ day: one, cost: spent(inBucket(usage, one)) }))
    .reduce((best, entry) => (entry.cost > best.cost ? entry : best), { cost: 0, day: today });
  const perDay = (pick: (row: Priced) => number) =>
    fortnight.days.map((bucket) => ({
      bucket,
      value: inBucket(fortnightRows, bucket).reduce((sum, row) => sum + pick(row), 0),
    }));
  const perPrompt = weekCounts.prompts === 0 ? null : weekCost / weekCounts.prompts;
  const perSession = sessionsWeek === 0 ? null : weekCost / sessionsWeek;
  const ratio = weekCounts.inputTokens === 0 ? null : weekCounts.outputTokens / weekCounts.inputTokens;
  return (
    <>
      <PageHeader title="Stats" description={meta} />
      <div className="grid gap-6">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <Tile
            label="Cost today"
            value={money(todayCost)}
            note={
              <Trend
                change={relative(todayCost, weekCost / weekDays)}
                against="vs the 7-day average"
                size={asPercent}
              />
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
        <div className="grid gap-6 xl:grid-cols-3">
          <Panel
            title="Cost per day"
            description={`${fortnight.days.length} days · peak ${peak.day}, ${money(peak.cost)}`}
          >
            <Legend bands={bands} />
            <StackedBars
              rows={costRows(fortnightRows, fortnight.days, bands)}
              bands={bands}
              format={money}
              label="Cost per day, stacked by model"
            />
          </Panel>
          <Panel title="Cost over the month" description="stacked by model">
            <Legend bands={bands} />
            <StackedArea
              rows={costRows(usage, month.days, bands)}
              bands={bands}
              format={money}
              label="Cost over 30 days, stacked by model"
            />
          </Panel>
          <Panel title="Model mix" description="30 days, by cost">
            <Donut
              slices={bands.map((band) => ({ ...band, value: bandCost(band, bands, monthModels) }))}
              hero={dollars(monthCost)}
              sub="30 days"
              label="Model mix by cost over 30 days"
              format={money}
            />
            <Table>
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
            </Table>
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
                <p className="text-2xl font-light tabular-nums">{tokens(rows.at(-1)?.value ?? 0)}</p>
                <MiniBars rows={rows} format={tokens} label={`${title} per day`} />
              </Panel>
            );
          })}
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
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
        </div>
        <Panel title="By repo" description="30 days">
          <SplitTable heading="Repo" field="repo" splits={splits} />
        </Panel>
      </div>
    </>
  );
};
