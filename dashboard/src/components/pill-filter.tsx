import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import { all, type Search } from "../app";
import type { Tone } from "../lib";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "./ui/command";

export type PillChoice = { value: string; label: string };

export const PillFilter = ({
  param,
  noun,
  tone,
  choices,
  search,
}: {
  param: string;
  noun: string;
  tone: Tone;
  choices: PillChoice[];
  search: Search;
}) => {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const picked = all(search[param]);
  const labelOf = (value: string): string => choices.find((choice) => choice.value === value)?.label ?? value;
  const change = (values: string[]) => navigate({ to: ".", search: { ...search, [param]: values, cursor: "" } });
  const words = typed.trim().toLowerCase();
  const remaining = choices.filter(
    (choice) => !picked.includes(choice.value) && `${choice.label} ${choice.value}`.toLowerCase().includes(words),
  );
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Popover.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          setTyped("");
        }}
      >
        <Popover.Trigger asChild>
          <Button variant="outline" size="sm" aria-label={`Filter by ${noun}`}>
            {picked.length === 0 ? `All ${noun}s` : `${picked.length} ${noun}${picked.length === 1 ? "" : "s"}`}
            <ChevronDownIcon />
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={8}
            collisionPadding={12}
            className="z-50 w-80 max-w-[calc(100vw-1.5rem)] rounded-lg bg-popover shadow-float"
          >
            <Command shouldFilter={false} loop>
              <CommandInput value={typed} onValueChange={setTyped} placeholder={`Search ${noun}s…`} className="h-11" />
              <CommandList className="max-h-72">
                <CommandEmpty>No {noun} matches.</CommandEmpty>
                {remaining.map((choice) => (
                  <CommandItem
                    key={choice.value}
                    value={choice.value}
                    onSelect={() => {
                      change([...picked, choice.value]);
                      setTyped("");
                    }}
                  >
                    <span className="truncate">{choice.label}</span>
                  </CommandItem>
                ))}
              </CommandList>
            </Command>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {picked.map((value) => (
        <Badge key={value} tone={tone} className="max-w-full gap-1 py-1 pr-1 text-[13px]">
          <span className="truncate">{labelOf(value)}</span>
          <button
            type="button"
            aria-label={`Remove ${labelOf(value)}`}
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded-full hover:bg-foreground/10"
            onClick={() => change(picked.filter((other) => other !== value))}
          >
            <XIcon />
          </button>
        </Badge>
      ))}
    </div>
  );
};
