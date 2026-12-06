import { cn } from "../lib";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

export const AnswerOptions = ({
  options,
  label = "Answer",
  numbered = false,
  disabled,
  send,
}: {
  options: string[];
  label?: string;
  numbered?: boolean;
  disabled: boolean;
  send: (text: string) => void;
}) =>
  options.map((text, index) => (
    <Button
      // biome-ignore lint/suspicious/noArrayIndexKey: Offered positions are fixed and texts can repeat.
      key={`${index}:${text}`}
      type="button"
      size="sm"
      variant="outline"
      className={cn(
        "h-auto min-h-11 max-w-full whitespace-normal text-left wrap-anywhere",
        numbered
          ? "grid w-full grid-cols-[auto_minmax(0,1fr)] justify-start gap-3 rounded-pm-sm px-3 py-2 sm:min-h-9"
          : "sm:min-h-7 sm:px-2",
      )}
      disabled={disabled}
      aria-label={`${label}${numbered ? ` ${index + 1}` : ""}: ${text}`}
      onClick={() => send(text)}
    >
      {numbered && (
        <span
          aria-hidden="true"
          className={cn(
            "grid size-6 place-items-center rounded-full text-xs",
            index === 0 ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
          )}
        >
          {index + 1}
        </span>
      )}
      <span className="wrap-anywhere">
        {text}
        {numbered && index === 0 && (
          <Badge className="ml-2 align-[1px]" tone="accent">
            Recommended
          </Badge>
        )}
      </span>
    </Button>
  ));
