import { useQuery } from "@tanstack/react-query";
import {
  DAY_MS,
  type ModelBucket,
  monthsBetween,
  type RepoHours,
  repoLabel,
  STALE_AFTER_DAYS,
  USAGE_CHART_DAYS,
  USAGE_MONTH_DAYS,
  usageMonth,
} from "../../../src/model";
import { byModel, cacheHit, countedTokens, pricedIn, priceOf, spent, totalled } from "../../../src/usage";
import { api, settled } from "../api";
import { Heatmap, HorizontalBars, Legend, StackedBars } from "../components/charts";
import { Callout, EmptyState, Facts, Loading, PageHeader, Panel, Problem } from "../components/parts";
import { money, percent, plural, tokens } from "../format";
import { bandsOf, costRows, inBucket, totalCost, within } from "../usage";

const MILLION = 1_000_000;

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const daysAgo = (at: string, now: number): number => Math.max(0, Math.floor((now - Date.parse(at)) / DAY_MS));

const roundHours = (ms: number): string => {
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60)}h`;
};

const graded = (rows: ModelBucket[], buckets: string[]) =>
  buckets
    .map((bucket) => ({ bucket, counts: totalled(inBucket(rows, bucket)) }))
    .filter((entry) => entry.counts.inputTokens + entry.counts.cacheReadTokens > 0)
    .map((entry) => ({ ...entry, hit: cacheHit(entry.counts) }));

const repoBars = (repos: RepoHours[], label: string) => (
  <HorizontalBars
    label={label}
    rows={repos.map((repo) => ({
      label: repoLabel(repo.repo),
      title: repo.repo === "" ? "global" : repo.repo,
      value: repo.ms,
      text: roundHours(repo.ms),
    }))}
  />
);

const MonthByMonth = ({ months, monthly }: { months: string[]; monthly: ModelBucket[] }) => {
  if (monthly.length === 0) {
    return (
      <EmptyState
        headline="No month of usage is on record yet."
        hint="A month appears here as soon as a session reports the tokens it spent."
      />
    );
  }
  const models = byModel(monthly);
  if (pricedIn(models) === 0) {
    return (
      <EmptyState
        headline="No model on record carries a price."
        hint={`${models.map((model) => model.model).join(", ")} ${models.length === 1 ? "has" : "have"} no entry in the price table, so these months are counted and never priced.`}
      />
    );
  }
  const bands = bandsOf(models);
  const peak = months
    .map((month) => ({ month, models: byModel(inBucket(monthly, month)) }))
    .reduce((best, entry) => (spent(entry.models) > spent(best.models) ? entry : best));
  return (
    <>
      <Legend bands={bands} />
      <StackedBars
        rows={costRows(monthly, months, bands)}
        bands={bands}
        format={money}
        label="Cost by month, stacked by model"
      />
      <Callout>
        <strong>{totalCost(models)}</strong> and {tokens(countedTokens(totalled(monthly)))} tokens over{" "}
        {plural(months.length, "month", "months")}, peaking in <strong>{peak.month}</strong> at {totalCost(peak.models)}
        .
      </Callout>
    </>
  );
};

const CacheDrift = ({ months, monthly }: { months: string[]; monthly: ModelBucket[] }) => {
  const rows = graded(monthly, months);
  const first = rows[0];
  const last = rows.at(-1);
  if (first === undefined || last === undefined) {
    return (
      <EmptyState
        headline="No month has any input to grade."
        hint="A month earns a hit rate once a session reports fresh input or a cache read."
      />
    );
  }
  return (
    <>
      <HorizontalBars
        label="Cache hit rate by month"
        max={1}
        rows={rows.map((entry) => ({
          label: entry.bucket,
          title: `${entry.bucket} · ${tokens(entry.counts.cacheReadTokens)} cached of ${tokens(entry.counts.inputTokens + entry.counts.cacheReadTokens)}`,
          value: entry.hit,
          text: percent(entry.hit, 1),
        }))}
      />
      <Callout>
        {first.bucket === last.bucket ? (
          <>
            <strong>{first.bucket}</strong> is the only month with input to grade, at {percent(first.hit, 1)}.
          </>
        ) : (
          <>
            The hit rate went from <strong>{percent(first.hit, 1)}</strong> in {first.bucket} to{" "}
            <strong>{percent(last.hit, 1)}</strong> in {last.bucket}.
          </>
        )}
      </Callout>
    </>
  );
};

// The last 14 days and everything the rollups hold: the memories carrying the recalls and the
// ones going stale, what the cache saved, when sessions run and where their hours went.
export const InsightsPage = () => {
  const read = useQuery({ queryKey: ["insights"], queryFn: () => settled(api.GET("/v2/stats/insights")) });
  if (read.error) return <Problem error={read.error} />;
  if (read.data === undefined) return <Loading />;
  const insights = read.data;
  const now = Date.now();
  const counts = totalled(insights.usage);
  const carried = insights.working.entries.reduce((sum, entry) => sum + entry.recalls, 0);
  const savings = insights.usage.reduce((sum, row) => {
    const price = priceOf(row.provider, row.model);
    return price === null ? sum : sum + (row.cacheReadTokens * (price.input - price.cacheRead)) / MILLION;
  }, 0);
  const ranked = graded(insights.usage, insights.fortnight.days).sort((left, right) => left.hit - right.hit);
  const worst = ranked[0];
  const best = ranked.at(-1);
  const busiest = insights.rhythm.reduce((top, cell) => (cell.sessions > top.sessions ? cell : top), {
    weekday: 0,
    hour: 0,
    sessions: 0,
  });
  const totalMs = insights.repos.reduce((sum, repo) => sum + repo.ms, 0);
  const leader = insights.repos[0];
  const months = monthsBetween(insights.monthly[0]?.bucket ?? "", usageMonth(now));
  const monthly = within(insights.monthly, months[0] ?? "", months.at(-1) ?? "");
  const allMs = insights.allTime.reduce((sum, repo) => sum + repo.ms, 0);
  const allSessions = insights.allTime.reduce((sum, repo) => sum + repo.sessions, 0);
  const allLeader = insights.allTime[0];
  return (
    <>
      <PageHeader title="Insights" meta={`last ${USAGE_CHART_DAYS} days · all time`} />
      <div className="grid gap-4">
        <div className="grid gap-4 lg:grid-cols-3">
          <Panel title="The working set" period={`most recalled · recalled in the last ${USAGE_MONTH_DAYS} days`}>
            {insights.working.entries.length === 0 ? (
              <EmptyState
                headline="No memory has been recalled lately."
                hint="A memory lands here once a session recalls it."
              />
            ) : (
              <>
                <Facts
                  items={insights.working.entries.map((entry, index) => ({
                    name: entry.memoryName,
                    value: index === 0 ? `${entry.recalls} recalls` : String(entry.recalls),
                  }))}
                />
                <Callout>
                  {insights.working.entries.length === 1
                    ? "One memory carries"
                    : `These ${insights.working.entries.length} carry`}{" "}
                  <strong>{percent(insights.working.recalls === 0 ? 0 : carried / insights.working.recalls, 0)}</strong>{" "}
                  of every recall in the window. They are the ones worth keeping sharp.
                </Callout>
              </>
            )}
          </Panel>
          <Panel title="Going stale" period={`not recalled in ${STALE_AFTER_DAYS}+ days, or never`}>
            {insights.stale.entries.length === 0 ? (
              <EmptyState
                headline="Nothing is going stale."
                hint="Every memory has been recalled recently enough to earn its place."
              />
            ) : (
              <>
                <Facts
                  items={insights.stale.entries.map((entry) => ({
                    name: entry.memoryName,
                    value:
                      entry.lastRecalledAt === null
                        ? `never · saved ${daysAgo(entry.createdAt, now)}d`
                        : `${daysAgo(entry.lastRecalledAt, now)}d ago`,
                    warn: true,
                  }))}
                />
                <Callout>
                  <strong>
                    {insights.stale.atRisk} of {insights.stale.total}
                  </strong>{" "}
                  memories are at risk. Prune them or fold them into the ones that do get recalled — a smaller store
                  ranks better.
                </Callout>
              </>
            )}
          </Panel>
          <Panel title="Cache economics" period={`${USAGE_CHART_DAYS} days`}>
            {counts.cacheReadTokens === 0 ? (
              <EmptyState
                headline="No cache read is recorded yet."
                hint="Cache economics appear once a session reuses a prompt prefix."
              />
            ) : (
              <>
                <Facts
                  items={[
                    { name: "Cache reads", value: `${tokens(counts.cacheReadTokens)} tokens` },
                    { name: "Saved vs fresh input", value: `≈ ${money(savings)}` },
                    ...(best === undefined || worst === undefined || best.bucket === worst.bucket
                      ? []
                      : [
                          { name: "Best day", value: `${best.bucket} · ${percent(best.hit, 1)}` },
                          { name: "Worst day", value: `${worst.bucket} · ${percent(worst.hit, 1)}`, warn: true },
                        ]),
                  ]}
                />
                <Callout>
                  <strong>{percent(cacheHit(counts), 0)}</strong> of the fortnight's input came back out of the cache,
                  at a tenth of the price of a fresh read.
                </Callout>
              </>
            )}
          </Panel>
        </div>
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <Panel title="The rhythm" period={`sessions by hour and weekday · ${USAGE_CHART_DAYS} days`}>
            {insights.rhythm.length === 0 ? (
              <EmptyState
                headline="No session has been recorded yet."
                hint="The week fills in as sessions sync from your hosts."
              />
            ) : (
              <>
                <Heatmap cells={insights.rhythm} label="Sessions by hour of day and weekday" />
                <Callout>
                  The busiest hour is <strong>{`${String(busiest.hour).padStart(2, "0")}:00`}</strong> on{" "}
                  {WEEKDAY_NAMES[busiest.weekday]}, with {plural(busiest.sessions, "session", "sessions")} started.
                </Callout>
              </>
            )}
          </Panel>
          <Panel title="Where the hours went" period={`session time by repo · ${USAGE_CHART_DAYS} days`}>
            {insights.repos.length === 0 ? (
              <EmptyState
                headline="No session ran in this window."
                hint="A session's span lands here as soon as it syncs."
              />
            ) : (
              <>
                {repoBars(insights.repos, "Session time by repo")}
                <Callout>
                  <strong>{repoLabel(leader?.repo ?? "")}</strong> took {roundHours(leader?.ms ?? 0)} of the fortnight's{" "}
                  {roundHours(totalMs)} of session time.
                </Callout>
              </>
            )}
          </Panel>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <Panel title="Month by month" period="cost by model · every month on record">
            <MonthByMonth months={months} monthly={monthly} />
          </Panel>
          <Panel title="Busiest repos" period="session time · every session on record">
            {allLeader === undefined ? (
              <EmptyState
                headline="No session has ever synced."
                hint="Every session that syncs lands here, and stays."
              />
            ) : (
              <>
                {repoBars(insights.allTime, "Session time by repo, all time")}
                <Callout>
                  <strong>{repoLabel(allLeader.repo)}</strong> took {roundHours(allLeader.ms)} of the{" "}
                  {roundHours(allMs)}{" "}
                  {insights.allTime.length === 1
                    ? "the one repo on record holds"
                    : `these ${insights.allTime.length} repos hold`}
                  , over {plural(allSessions, "session", "sessions")}.
                </Callout>
              </>
            )}
          </Panel>
          <Panel title="Cache drift" period="hit rate by month · every month on record">
            <CacheDrift months={months} monthly={monthly} />
          </Panel>
        </div>
      </div>
    </>
  );
};
