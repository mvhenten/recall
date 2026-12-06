import { useMutation, useQuery } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api, type Schemas, settled } from "../api";
import { Note } from "../components/parts";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input, NativeSelect } from "../components/ui/input";
import { Sheet, SheetContent, SheetTrigger } from "../components/ui/sheet";
import { referenceKindLabel } from "./work-card";

export const referenceTypes = ["Implements", "Blocks", "Reviews", "Mentions"] as const;
const urlKinds = ["Issue", "PullRequest", "Doc", "File"] as const;

const ReferenceForm = ({ itemId, close }: { itemId: string; close: () => void }) => {
  const [type, setType] = useState<Schemas["ReferenceType"]>("Implements");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Schemas["ReferenceTargetMatch"]>();
  const [kind, setKind] = useState<Schemas["UrlPick"]["kind"]>("Issue");
  const [url, setUrl] = useState("");
  const q = search.trim();
  const matches = useQuery({
    queryKey: ["pm", "reference-targets", type, q],
    enabled: q !== "",
    queryFn: ({ signal }) =>
      settled(api.GET("/dashboard/api/v2/work/reference-targets", { params: { query: { q, type } }, signal })),
  });
  const add = useMutation({
    mutationFn: (target: Schemas["ReferencePick"]) =>
      settled(
        api.POST("/dashboard/api/v2/work/items/{itemId}/references", {
          params: { path: { itemId } },
          body: { type, target },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => client.invalidateQueries({ queryKey: ["pm", "work-board"] }),
  });

  const changeType = (next: Schemas["ReferenceType"]) => {
    setType(next);
    setPicked(undefined);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target =
      picked?.kind === "Item" ? { kind: picked.kind, itemId: picked.itemId } : (picked ?? { kind, url: url.trim() });
    add.mutate(target, { onSuccess: close });
  };

  return (
    <form onSubmit={submit}>
      <fieldset disabled={add.isPending} className="grid min-w-0 gap-3 sm:gap-4">
        <label htmlFor="reference-type" className="grid gap-1 text-sm">
          Type
          <NativeSelect
            id="reference-type"
            className="max-sm:h-11"
            value={type}
            onChange={(event) => changeType(event.currentTarget.value as Schemas["ReferenceType"])}
          >
            {referenceTypes.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </NativeSelect>
        </label>
        <div className="grid min-w-0 gap-1">
          <label htmlFor="reference-search" className="text-sm">
            Search items and artifacts
          </label>
          <Input
            id="reference-search"
            type="search"
            value={search}
            maxLength={2000}
            className="max-sm:h-11 max-sm:text-base"
            onChange={(event) => {
              setSearch(event.currentTarget.value);
              setPicked(undefined);
            }}
          />
          {q && (
            <div className="max-h-12 overflow-y-auto overscroll-contain sm:max-h-40">
              {matches.isPending && (
                <p role="status" className="text-sm text-muted-foreground">
                  Searching…
                </p>
              )}
              {matches.error && (
                <div role="alert">
                  <Note tone="bad">{matches.error.message}</Note>
                </div>
              )}
              {matches.data?.targets.length === 0 && (
                <p role="status" className="text-sm text-muted-foreground">
                  No matches.
                </p>
              )}
              {matches.data && matches.data.targets.length > 0 && (
                <ul className="divide-y rounded-md border">
                  {matches.data.targets.map((match) => {
                    const item = match.kind === "Item";
                    const id = item ? match.itemId : match.name;
                    const selected =
                      picked?.kind === "Item" ? item && picked.itemId === id : !item && picked?.name === id;
                    return (
                      <li key={`${match.kind}:${id}`}>
                        <button
                          type="button"
                          aria-pressed={selected}
                          className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 px-3 py-1 text-left text-sm hover:bg-muted aria-pressed:bg-muted focus-visible:-outline-offset-2"
                          onClick={() => {
                            setPicked(match);
                            setUrl("");
                          }}
                        >
                          <span className="wrap-anywhere">{item ? match.title : match.name}</span>
                          <Badge>{match.kind}</Badge>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-2">
          <label htmlFor="reference-kind" className="grid gap-1 text-sm">
            Link kind
            <NativeSelect
              id="reference-kind"
              value={kind}
              className="max-sm:h-11"
              onChange={(event) => setKind(event.currentTarget.value as Schemas["UrlPick"]["kind"])}
            >
              {urlKinds.map((option) => (
                <option key={option} value={option}>
                  {referenceKindLabel(option)}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label htmlFor="reference-url" className="grid min-w-0 gap-1 text-sm">
            URL
            <Input
              id="reference-url"
              type="url"
              inputMode="url"
              placeholder="https://"
              value={url}
              className="min-w-0 max-sm:h-11 max-sm:text-base"
              onChange={(event) => {
                setUrl(event.currentTarget.value);
                setPicked(undefined);
              }}
            />
          </label>
        </div>
        {add.error && (
          <div role="alert">
            <Note tone="bad">{add.error.message}</Note>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" className="max-sm:h-11" onClick={close}>
            Cancel
          </Button>
          <Button className="max-sm:h-11 max-sm:flex-1" disabled={!picked && !url.trim()}>
            {add.isPending ? "Adding…" : "Add"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
};

export const ReferencePicker = ({ itemId }: { itemId: string }) => {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button size="sm" variant="outline" className="w-fit max-sm:h-11">
          <PlusIcon /> Add reference
        </Button>
      </SheetTrigger>
      <SheetContent title="Add a reference" aria-describedby={undefined}>
        <ReferenceForm itemId={itemId} close={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
};
