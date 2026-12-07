import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { Popover } from "radix-ui";
import { useRef, useState } from "react";
import { all, type Search } from "../app";
import type { Tone } from "../lib";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "./ui/command";

type PillChoice = { value: string; label: string };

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
  const trigger = useRef<HTMLButtonElement>(null);
  const [typed, setTyped] = useState("");
  const picked = all(search[param]);
  const labelOf = (value: string): string => choices.find((choice) => choice.value === value)?.label ?? value;
  const change = (values: string[]) => navigate({ to: ".", search: { ...search, [param]: values, cursor: "" } });
  const remaining = choices.filter((choice) => !picked.includes(choice.value));
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <Popover.Root onOpenChange={() => setTyped("")}>
        <Popover.Trigger asChild>
          <Button ref={trigger} variant="outline" size="sm">
            {picked.length === 0 ? `All ${noun}s` : `${picked.length} ${noun}${picked.length === 1 ? "" : "s"}`}
            <ChevronDownIcon />
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            aria-label={`Filter by ${noun}`}
            align="start"
            sideOffset={8}
            collisionPadding={12}
            className="z-50 w-80 max-w-[calc(100vw-1.5rem)] rounded-lg bg-popover shadow-float"
          >
            <Command label={`Search ${noun}s`} loop>
              <CommandInput value={typed} onValueChange={setTyped} placeholder={`Search ${noun}s…`} className="h-11" />
              <CommandList className="max-h-72">
                <CommandEmpty>No {noun} matches.</CommandEmpty>
                {remaining.map((choice) => (
                  <CommandItem
                    key={choice.value}
                    value={choice.value}
                    keywords={[choice.label]}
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
        <Badge key={value} tone={tone} className="max-w-full min-w-0 gap-0.5 py-0 pr-0 text-[13px]">
          <span className="truncate">{labelOf(value)}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0"
            aria-label={`Remove ${labelOf(value)}`}
            onClick={() => {
              change(picked.filter((other) => other !== value));
              trigger.current?.focus();
            }}
          >
            <XIcon />
          </Button>
        </Badge>
      ))}
    </div>
  );
};
