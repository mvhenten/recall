import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ExternalLinkIcon, Share2Icon } from "lucide-react";
import { ARTIFACT_SORTS, sortKey } from "../../../src/listing";
import { api, type Schemas, settled } from "../api";
import { one, type Search } from "../app";
import { ListEnd, SearchBox, SortPicker } from "../components/listing";
import { EmptyState, Loading, PageHeader, Problem, Toggles } from "../components/parts";
import { useMe } from "../components/shell";
import { Badge } from "../components/ui/badge";
import { Card } from "../components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { age, plural, sizeText } from "../format";
import type { Tone } from "../lib";

type ArtifactType = Schemas["ArtifactType"];

const TYPES: ArtifactType[] = ["site", "document", "audio", "podcast"];

export const TYPE_TONE: Record<ArtifactType, Tone> = {
  site: "s1",
  document: "t-reference",
  audio: "s2",
  podcast: "s3",
};

const emptyOf = (q: string, type: string) => {
  if (q !== "")
    return { headline: "No artifact matches this search.", hint: "Clear the search to read every artifact." };
  if (type !== "") return { headline: `No ${type} is published.`, hint: "Clear the filter to read every artifact." };
  return { headline: "No artifact is published yet.", hint: "Publish one with recall publish." };
};

// What this account published. Opening one is a second Access sign-in on the artifact hostname,
// so each opens in a tab of its own; its shares are managed here.
export const ArtifactsPage = () => {
  const search: Search = useSearch({ strict: false });
  const [q, type, sort, cursor] = [one(search.q), one(search.type), one(search.sort), one(search.cursor)];
  const me = useMe();
  const listed = useQuery({
    queryKey: ["artifacts", q, type, sort, cursor],
    enabled: me?.artifacts === true,
    queryFn: () =>
      settled(
        api.GET("/api/v2/artifacts", {
          params: {
            query: {
              q,
              cursor,
              type: TYPES.find((one) => one === type),
              sort: sortKey(ARTIFACT_SORTS, sort),
            },
          },
        }),
      ),
  });
  if (listed.error) return <Problem error={listed.error} />;
  if (me?.artifacts === false) {
    return (
      <>
        <PageHeader title="Artifacts" />
        <Card>
          <EmptyState
            headline="This recall publishes no artifacts."
            hint="Its deployment names no artifact hostname, so there is nothing to browse here."
          />
        </Card>
      </>
    );
  }
  if (listed.data === undefined) return <Loading />;
  const { artifacts, total, byType, nextCursor, cut } = listed.data;
  const now = Date.now();
  const sharing = me?.sharing === true;
  return (
    <>
      <PageHeader
        title="Artifacts"
        description={`${plural(total, "artifact", "artifacts")} published from this account`}
      />
      <div className="grid gap-5">
        <div className="flex flex-wrap items-center gap-3">
          <SearchBox
            key={q}
            search={search}
            placeholder="Search names, titles and descriptions…"
            className="min-w-64 flex-1"
          />
          {q === "" && <SortPicker search={search} sorts={ARTIFACT_SORTS} />}
        </div>
        <Toggles
          label="Filter by type"
          active={type}
          choices={[
            { value: "", label: `All ${total}` },
            ...byType.map((entry) => ({
              value: entry.type,
              label: `${entry.type} ${entry.count}`,
              tone: TYPE_TONE[entry.type],
            })),
          ]}
          to={(value) => ({ ...search, type: value, cursor: "" })}
        />
        <Card className="p-2">
          {artifacts.length === 0 ? (
            <EmptyState {...emptyOf(q, type)} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Artifact</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Size</TableHead>
                  <TableHead>Published</TableHead>
                  <TableHead>Who reads · writes</TableHead>
                  {sharing && <TableHead className="text-right">Shares</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {artifacts.map((artifact) => (
                  <TableRow key={artifact.artifactId}>
                    <TableCell className="max-w-96">
                      <a
                        href={artifact.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 hover:underline"
                      >
                        {artifact.name}
                        <ExternalLinkIcon className="size-3.5 text-faint" />
                      </a>
                      {artifact.title !== "" && artifact.title !== artifact.name && (
                        <p className="truncate text-xs text-faint">{artifact.title}</p>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge tone={TYPE_TONE[artifact.type]}>{artifact.type}</Badge>{" "}
                      <span className="text-xs text-faint">{plural(artifact.fileCount, "file", "files")}</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{sizeText(artifact.bytes)}</TableCell>
                    <TableCell>
                      <span title={new Date(artifact.updatedAt).toISOString()}>{age(artifact.updatedAt, now)} ago</span>
                      <p className="text-xs text-faint">{artifact.lastWriter}</p>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {artifact.read} · {artifact.write}
                    </TableCell>
                    {sharing && (
                      <TableCell className="text-right">
                        <Link
                          to="/artifacts/$name/shares"
                          params={{ name: artifact.name }}
                          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] text-muted-foreground hover:bg-muted"
                        >
                          <Share2Icon className="size-3.5" />
                          {artifact.shareCount === 0 ? "Share" : plural(artifact.shareCount, "share", "shares")}
                        </Link>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
        <ListEnd search={search} nextCursor={nextCursor} cut={cut} noun="artifacts" />
      </div>
    </>
  );
};
