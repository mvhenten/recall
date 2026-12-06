import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type Schemas, settled } from "../api";
import { Problem } from "../components/parts";
import { Button } from "../components/ui/button";
import { AddToProjectSheet, MembershipRefusal, removeProjectItem } from "./work-membership";

const MembershipChip = ({
  detail,
  membership,
}: {
  detail: Schemas["ItemDetail"];
  membership: Schemas["ProjectMembership"];
}) => {
  const remove = useMutation({ mutationFn: removeProjectItem });
  const { projectId, name, state } = membership;
  const ancestor =
    membership.kind === "Inherited"
      ? detail.ancestors.find(({ itemId }) => itemId === membership.ancestorItemId)
      : undefined;

  return (
    <li className="grid gap-2">
      <div className="flex items-center gap-1">
        <span className="rounded-full bg-muted px-3 py-1 text-sm wrap-anywhere">
          {name}
          {ancestor && ` via ${ancestor.title}`}
          {state === "Archived" && " · Archived"}
        </span>
        {state === "Open" && (
          <Button
            size="icon-sm"
            variant="ghost"
            className="shrink-0 max-sm:size-11"
            aria-label={`Remove from ${name}`}
            disabled={remove.isPending}
            onClick={() => remove.mutate({ projectId, itemId: detail.item.itemId })}
          >
            <XIcon />
          </Button>
        )}
      </div>
      {remove.error && <MembershipRefusal error={remove.error} membership={membership} />}
    </li>
  );
};

const ItemMembership = ({ detail }: { detail: Schemas["ItemDetail"] }) => {
  const [adding, setAdding] = useState(false);

  return (
    <div className="grid gap-3">
      {detail.memberships.length > 0 && (
        <section aria-label="Projects" className="grid gap-2">
          <h3 className="font-pm-heading">Projects</h3>
          <ul className="grid gap-2">
            {detail.memberships.map((membership) => (
              <MembershipChip key={membership.projectId} detail={detail} membership={membership} />
            ))}
          </ul>
        </section>
      )}
      <Button variant="outline" className="justify-self-start max-sm:h-11" onClick={() => setAdding(true)}>
        <PlusIcon /> Add to project
      </Button>
      {adding && <AddToProjectSheet detail={detail} close={() => setAdding(false)} />}
    </div>
  );
};

const ItemPanel = ({ itemId }: { itemId: string }) => {
  const item = useQuery({
    queryKey: ["pm", "item", itemId],
    queryFn: ({ signal }) =>
      settled(
        api.GET("/dashboard/api/v2/work/items/{itemId}", {
          params: { path: { itemId } },
          signal,
        }),
      ),
  });
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);

  return (
    <aside
      aria-labelledby="work-item-title"
      className="fixed z-40 grid content-start gap-5 overflow-y-auto border bg-card p-5 shadow-float max-sm:inset-x-0 max-sm:bottom-0 max-sm:h-[90dvh] max-sm:rounded-t-xl sm:inset-y-0 sm:right-0 sm:w-[clamp(480px,40vw,720px)] sm:rounded-l-xl sm:p-7"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {item.data && (
            <p className="text-sm text-muted-foreground">
              {item.data.item.kind} · {item.data.item.state.state}
            </p>
          )}
          <h2
            id="work-item-title"
            ref={title}
            tabIndex={-1}
            className="text-3xl font-pm-title leading-pm-title tracking-pm-title wrap-anywhere"
          >
            {item.data?.item.title ?? "Item"}
          </h2>
        </div>
        <Button asChild size="icon" variant="ghost" className="shrink-0 max-sm:size-11">
          <Link to="/work" search aria-label="Close item">
            <XIcon />
          </Link>
        </Button>
      </div>
      {item.isPending && <p role="status">Loading item…</p>}
      {item.error && <Problem error={item.error} />}
      {item.data && <ItemMembership detail={item.data} />}
    </aside>
  );
};

export const WorkItemPage = () => {
  const { id } = useParams({ from: "/work/items/$id" });
  return <ItemPanel key={id} itemId={id} />;
};
