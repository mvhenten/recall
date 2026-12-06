import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ARTIFACT_SORTS } from "../../../src/listing";
import { sizeText } from "../../../src/model";
import { ApiFailure, api, type Schemas, settled } from "../api";
import type { Search } from "../app";
import { ListEnd, SearchBox, SortPicker } from "../components/listing";
import { Chips, EmptyState, Loading, PageHeader, Problem } from "../components/parts";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { moment, plural } from "../format";

const TYPES: Schemas["ArtifactType"][] = ["site", "document", "audio"];

const emptyOf = (q: string, type: string) => {
  if (q !== "")
    return { headline: "No artifact matches this search.", hint: "Clear the search to read every artifact." };
  if (type !== "") return { headline: `No ${type} is published.`, hint: "Clear the filter to read every artifact." };
  return { headline: "No artifact is published yet.", hint: "Publish one with recall publish." };
};

// The artifacts this account published, off the same listing `recall artifacts` reads. Opening one
// is a second Access sign-in on the artifact hostname, so every link opens a tab of its own.
export const ArtifactsPage = () => {
  const search: Search = useSearch({ strict: false });
  const { q = "", type = "", sort = "", cursor = "" } = search;
  const listed = useQuery({
    queryKey: ["artifacts", q, type, sort, cursor],
    queryFn: () =>
      settled(
        api.GET("/v2/artifacts", {
          params: {
            query: {
              q,
              cursor,
              type: TYPES.find((one) => one === type),
              sort: ARTIFACT_SORTS.some((one) => one.key === sort)
                ? (sort as "newest" | "name" | "largest")
                : undefined,
            },
          },
        }),
      ),
  });
  if (listed.error instanceof ApiFailure && listed.error.status === 404 && q === "" && type === "") {
    return (
      <>
        <PageHeader title="Artifacts" meta="publishing is off" />
        <EmptyState
          headline="This recall publishes no artifacts."
          hint="Its deployment names no artifact hostname, so there is nothing to browse here."
        />
      </>
    );
  }
  if (listed.error) return <Problem error={listed.error} />;
  if (listed.data === undefined) return <Loading />;
  const { artifacts, counts, nextCursor, cut } = listed.data;
  return (
    <>
      <PageHeader title="Artifacts" meta={plural(counts.total, "artifact", "artifacts")} />
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex-1">
            <SearchBox key={q} search={search} placeholder="Search artifacts…" />
          </div>
          {q === "" && <SortPicker search={search} sorts={ARTIFACT_SORTS} />}
        </div>
        <Chips
          label="Filter by type"
          all={`All ${counts.total}`}
          active={type}
          chips={counts.byType.map((entry) => ({ value: entry.type, label: `${entry.type} ${entry.count}` }))}
          to={(value) => ({ ...search, type: value, cursor: "" })}
        />
        {artifacts.length === 0 ? (
          <EmptyState {...emptyOf(q, type)} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead>Published</TableHead>
                <TableHead>Read · write</TableHead>
                <TableHead>By · shares</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {artifacts.map((artifact) => (
                <TableRow key={artifact.artifactId}>
                  <TableCell>
                    <a
                      href={artifact.url}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-primary hover:underline"
                    >
                      {artifact.name}
                    </a>
                    {artifact.title !== "" && artifact.title !== artifact.name && (
                      <p className="text-xs text-muted-foreground">{artifact.title}</p>
                    )}
                  </TableCell>
                  <TableCell>
                    {artifact.type} · {plural(artifact.fileCount, "file", "files")}
                  </TableCell>
                  <TableCell className="text-right">{sizeText(artifact.bytes)}</TableCell>
                  <TableCell>{moment(artifact.updatedAt)}</TableCell>
                  <TableCell>
                    {artifact.read} · {artifact.write}
                  </TableCell>
                  <TableCell>
                    <p className="text-xs">{artifact.lastWriter}</p>
                    <Link
                      to="/artifacts/$name/shares"
                      params={{ name: artifact.name }}
                      className="text-xs text-primary hover:underline"
                    >
                      {artifact.shareCount === 0 ? "Share" : plural(artifact.shareCount, "share", "shares")}
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <ListEnd search={search} nextCursor={nextCursor} cut={cut} noun="artifacts" />
      </div>
    </>
  );
};
