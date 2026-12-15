import { useMutation } from "@tanstack/react-query";
import { EllipsisIcon } from "lucide-react";

import { Problem } from "@/components/app/parts";
import { stateLabel } from "@/components/app/work-parts";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api, type Schemas, settled } from "@/lib/api.ts";

export type ProjectSide = { add: Schemas["Project"] } | { archive: Schemas["Project"] };

export function ProjectMenu({ project, open }: { project: Schemas["Project"]; open: (side: ProjectSide) => void }) {
  const target = project.state === "Open" ? "Inactive" : "Open";
  const switchState = useMutation({
    mutationFn: () =>
      settled(
        api.PUT("/api/v2/work/projects/{projectId}/state", {
          params: { path: { projectId: project.projectId } },
          body: { state: target },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => client.invalidateQueries({ queryKey: ["pm"] }),
  });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${project.name}`} />}
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {project.state === "Archived" ? (
            <DropdownMenuItem disabled>Archived projects are final</DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem onClick={() => open({ add: project })}>Add work</DropdownMenuItem>
              <DropdownMenuItem disabled={switchState.isPending} onClick={() => switchState.mutate()}>
                {target === "Open" ? "Mark active" : "Mark not active"}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => open({ archive: project })}>Archive project</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {switchState.error && (
        <Problem error={switchState.error} what={`${project.name} (${stateLabel(project.state)})`} />
      )}
    </>
  );
}
