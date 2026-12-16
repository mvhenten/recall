import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { Heatmap, HorizontalBars, Legend, StackedBars } from "@/components/app/charts";
import { Blank, Facts, Loading, Note, Panel, Problem } from "@/components/app/parts";
import { PageHeader } from "@/components/shell/page-header";
import { api, type Schemas, settled } from "@/lib/api.ts";
import { money, percent, plural, tokens } from "@/lib/format.ts";
import { bandsOf, byModel, costRows, inBucket, type Priced, pricedSum, spent, within } from "@/usage.ts";
import { monthsBetween, repoLabel, STALE_AFTER_DAYS } from "../../../src/model";
import { cacheHit, countedTokens, priceOf, totalled } from "../../../src/usage";

const MILLION = 1_000_000;
const DAY_MS = 86_400_000;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const daysAgo = (at: number, now: number): number => Math.max(0, Math.floor((now - at) / DAY_MS));

const roundHours = (ms: number): string => {
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60)}h`;
};

const openTime = (ms: number): string => (ms > 0 ? ` (${roundHours(ms)} open time)` : "");

type Bucketed = Schemas["PricedBucket"];

const graded = (rows: Bucketed[], buckets: string[]) =>
  buckets
    .map((bucket) => ({ bucket, counts: totalled(inBucket(rows, bucket)) }))
    .filter((entry) => entry.counts.inputTokens + entry.counts.cacheReadTokens > 0)
    .map((entry) => ({ ...entry, hit: cacheHit(entry.counts) }));

const RepoBars = ({ repos, label }: { repos: Schemas["RepoHours"][]; label: string }) => (
  <HorizontalBars
    label={label}
    rows={repos.map((repo) => ({
      label: repoLabel(repo.repo),
      title: repo.repo === "" ? "global" : repo.repo,
      value: repo.estimatedTurnMs,
      text: `~${roundHours(repo.estimatedTurnMs)}${openTime(repo.openMs)}`,
    }))}
  />
);

const MonthByMonth = ({ months, monthly }: { months: string[]; monthly: Bucketed[] }) => {
  if (monthly.length === 0) {
    return (
      <Blank
        title="No month of usage is on record yet."
        hint="A month appears as soon as a session reports the tokens it spent."
      />
    );
  }
  const models = byModel(monthly);
  if (models.every((model) => model.cost === null)) {
    return <Blank title="No model on record carries a price." hint="These months are counted and never priced." />;
  }
  const bands = bandsOf(models);
  const peak = months
    .map((month) => ({ month, rows: inBucket(monthly, month) }))
    .reduce((best, entry) => (spent(entry.rows) > spent(best.rows) ? entry : best));
  return (
    <>
      <Legend bands={bands} />
      <StackedBars
        rows={costRows(monthly, months, bands)}
        bands={bands}
        format={money}
        label="Cost by month, stacked by model"
      />
      <p className="text-sm text-muted-foreground">
        {pricedSum(monthly)} and {tokens(countedTokens(totalled(monthly)))} tokens over{" "}
        {plural(months.length, "month", "months")}, the most in {peak.month} at {pricedSum(peak.rows)}.
      </p>
    </>
  );
};

const CacheDrift = ({ months, monthly }: { months: string[]; monthly: Bucketed[] }) => {
  const rows = graded(monthly, months);
  const first = rows[0];
  const last = rows.at(-1);
  if (first === undefined || last === undefined) {
    return (
      <Blank title="No month has any input to grade." hint="A month earns a hit rate once a session reports input." />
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
      <p className="text-sm text-muted-foreground">
        {first.bucket === last.bucket
          ? `${first.bucket} is the only month with input to grade, at ${percent(first.hit, 1)}.`
          : `From ${percent(first.hit, 1)} in ${first.bucket} to ${percent(last.hit, 1)} in ${last.bucket}.`}
      </p>
    </>
  );
};

// The last fortnight and everything the rollups hold: which memories carry the recalls and which
// are going stale, what the cache saved, when sessions run and where their hours went.
export function InsightsPage() {
  const read = useQuery({
    queryKey: ["insights"],
    queryFn: ({ signal }) => settled(api.GET("/api/v2/insights", { signal })),
  });
  if (read.error) return <Problem error={read.error} what="The insights" retry={() => void read.refetch()} />;
  if (read.data === undefined) return <Loading />;
  const insights = read.data;
  const now = Date.now();
  const counts = totalled(insights.usage);
  const carried = insights.working.entries.reduce((sum, entry) => sum + entry.recalls, 0);
  const savings = insights.usage.reduce((sum, row: Priced) => {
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
  const { fortnightTotal, allTimeTotal } = insights;
  const leader = insights.repos[0];
  const months = monthsBetween(insights.monthly[0]?.bucket ?? "", new Date(now).toISOString().slice(0, 7));
  const monthly = within(insights.monthly, months[0] ?? "", months.at(-1) ?? "");
  const allLeader = insights.allTime[0];
  const days = insights.fortnight.days.length;
  return (
    <div className="grid gap-6">
      <PageHeader title="Insights">
        <span className="text-sm text-muted-foreground">The last {days} days, and everything on record</span>
      </PageHeader>
      <div className="grid gap-6">
        <div className="grid gap-6 lg:grid-cols-3">
          <Panel title="The working set" description="most recalled in the last 30 days">
            {insights.working.entries.length === 0 ? (
              <Blank
                title="No memory has been recalled lately."
                hint="A memory lands here once a session recalls it."
              />
            ) : (
              <>
                <Facts
                  items={insights.working.entries.map((entry) => ({
                    name: entry.name,
                    value: (
                      <Link to="/memory/$memoryName" params={{ memoryName: entry.name }} className="hover:underline">
                        {plural(entry.recalls, "recall", "recalls")}
                      </Link>
                    ),
                  }))}
                />
                <Note tone="accent">
                  {insights.working.entries.length === 1
                    ? "This one carries"
                    : `These ${insights.working.entries.length} carry`}{" "}
                  {percent(insights.working.recalls === 0 ? 0 : carried / insights.working.recalls, 0)} of every recall.
                  They are the ones worth keeping sharp.
                </Note>
              </>
            )}
          </Panel>
          <Panel title="Going stale" description={`not recalled in ${STALE_AFTER_DAYS} days, or never`}>
            {insights.stale.entries.length === 0 ? (
              <Blank
                title="Nothing is going stale."
                hint="Every memory was recalled recently enough to earn its place."
              />
            ) : (
              <>
                <Facts
                  items={insights.stale.entries.map((entry) => ({
                    name: entry.name,
                    value: entry.recalled
                      ? `${daysAgo(entry.lastRecalledAt, now)}d since a recall`
                      : `never, saved ${daysAgo(entry.createdAt, now)}d ago`,
                  }))}
                />
                <Note tone="warn">
                  {insights.stale.atRisk} of {insights.stale.total} memories are at risk. Prune them or fold them into
                  ones that do get recalled: a smaller store ranks better.
                </Note>
              </>
            )}
          </Panel>
          <Panel title="Cache economics" description={`${days} days`}>
            {counts.cacheReadTokens === 0 ? (
              <Blank
                title="No cache read is recorded yet."
                hint="This fills in once a session reuses a prompt prefix."
              />
            ) : (
              <>
                <Facts
                  items={[
                    { name: "Cache reads", value: `${tokens(counts.cacheReadTokens)} tokens` },
                    { name: "Saved against fresh input", value: `≈ ${money(savings)}` },
                    ...(best === undefined || worst === undefined || best.bucket === worst.bucket
                      ? []
                      : [
                          { name: "Best day", value: `${best.bucket} · ${percent(best.hit, 1)}` },
                          { name: "Worst day", value: `${worst.bucket} · ${percent(worst.hit, 1)}` },
                        ]),
                  ]}
                />
                <Note tone="good">
                  {percent(cacheHit(counts), 0)} of the fortnight's input came back out of the cache, at a tenth of the
                  price of a fresh read.
                </Note>
              </>
            )}
          </Panel>
        </div>
        <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          <Panel title="The rhythm" description={`sessions started by hour and weekday · ${days} days`}>
            {insights.rhythm.length === 0 ? (
              <Blank title="No session has been recorded yet." hint="The week fills in as sessions sync." />
            ) : (
              <>
                <Heatmap cells={insights.rhythm} label="Sessions by hour of day and weekday" />
                <p className="text-sm text-muted-foreground">
                  The busiest hour is {String(busiest.hour).padStart(2, "0")}:00 on {WEEKDAYS[busiest.weekday]}, with{" "}
                  {plural(busiest.sessions, "session", "sessions")} started.
                </p>
              </>
            )}
          </Panel>
          <Panel title="Where the hours went" description={`estimated time in turns by repo · ${days} days`}>
            {leader === undefined ? (
              <Blank title="No session ran in this window." hint="A session's span lands here once it syncs." />
            ) : (
              <>
                <RepoBars repos={insights.repos} label="Estimated time in turns by repo" />
                <p className="text-sm text-muted-foreground">
                  {repoLabel(leader.repo)} took ~{roundHours(leader.estimatedTurnMs)} of ~
                  {roundHours(fortnightTotal.estimatedTurnMs)}
                  {openTime(fortnightTotal.openMs)}.
                </p>
              </>
            )}
          </Panel>
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
          <Panel title="Month by month" description="cost by model · every month on record">
            <MonthByMonth months={months} monthly={monthly} />
          </Panel>
          <Panel title="Busiest repos" description="estimated time in turns · every session on record">
            {allLeader === undefined ? (
              <Blank title="No session has ever synced." hint="Every session that syncs lands here, and stays." />
            ) : (
              <>
                <RepoBars repos={insights.allTime} label="Estimated time in turns by repo, all time" />
                <p className="text-sm text-muted-foreground">
                  {repoLabel(allLeader.repo)} took ~{roundHours(allLeader.estimatedTurnMs)} of ~
                  {roundHours(allTimeTotal.estimatedTurnMs)}
                  {openTime(allTimeTotal.openMs)}, over {plural(allTimeTotal.sessions, "session", "sessions")}.
                </p>
              </>
            )}
          </Panel>
          <Panel title="Cache drift" description="hit rate by month · every month on record">
            <CacheDrift months={months} monthly={monthly} />
          </Panel>
        </div>
      </div>
    </div>
  );
}
