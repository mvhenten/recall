import { useMutation, useQuery } from "@tanstack/react-query";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { moment } from "../format";
import { Loading, Note, Problem } from "./parts";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

export const DriverSeatCandidates = () => {
  const signedOut = useSignedOut();
  const list = useQuery({
    queryKey: ["pm", "driver-grants"],
    queryFn: ({ signal }) => settled(api.GET("/dashboard/api/v2/work/seat/grants", { signal })),
  });
  const write = useMutation({
    mutationFn: (action: { to: Schemas["SeatTransfer"]["to"] } | { signInId: string }) =>
      "to" in action
        ? settled(api.POST("/dashboard/api/v2/work/seat/transfer", { body: action }))
        : settled(
            api.DELETE("/dashboard/api/v2/work/seat/grants/{signInId}", {
              params: { path: { signInId: action.signInId } },
            }),
          ),
  });
  if (list.isPending) return <Loading />;
  if (list.isError && !list.data) return <Problem error={list.error} />;
  const { seat, grants } = list.data;
  const holder = seat.holder;
  const youHoldSeat = holder.kind === "You";
  const disabled = signedOut || write.isPending;
  return (
    <div className="grid gap-3 text-pm-dense leading-pm-dense tracking-pm-dense">
      {list.isError && <Problem error={list.error} />}
      <p className="wrap-anywhere">
        Current holder: <span className="font-pm-label">{youHoldSeat ? "You" : holder.clientName}</span>
      </p>
      {write.isError && (
        <Note tone="bad">
          <span role="alert" className="wrap-anywhere">
            {write.error.message}
          </span>
        </Note>
      )}
      <ul className="divide-y divide-border border-y border-border">
        <li className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <span className="font-pm-label">You</span>
          {youHoldSeat ? (
            <Badge tone="good">Holds the seat</Badge>
          ) : (
            <Button
              className="h-11 sm:h-8"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => write.mutate({ to: { kind: "You" } })}
            >
              Transfer seat
            </Button>
          )}
        </li>
        {grants.map(({ signInId, clientName, createdAt }) => (
          <li key={signInId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <div className="min-w-0 wrap-anywhere">
              <p className="font-pm-label">{clientName}</p>
              <time className="text-muted-foreground" dateTime={new Date(createdAt).toISOString()}>
                {moment(createdAt)}
              </time>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {holder.kind === "ChatAgent" && holder.signInId === signInId ? (
                <Badge tone="good">Holds the seat</Badge>
              ) : (
                <Button
                  className="h-11 sm:h-8"
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  aria-label={`Transfer seat to ${clientName}`}
                  onClick={() => write.mutate({ to: { kind: "ChatAgent", signInId } })}
                >
                  Transfer seat
                </Button>
              )}
              <Button
                className="h-11 sm:h-8"
                size="sm"
                variant="destructive"
                disabled={disabled}
                aria-label={`Take away Driver grant from ${clientName}`}
                onClick={() => write.mutate({ signInId })}
              >
                Take away
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
};
