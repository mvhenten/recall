import { cn } from "cn";
import { render } from "../../../../src/markdown";

// Text an agent or a reader wrote, drawn as recall's markdown.
export const Markdown = ({ text, className }: { text: string; className?: string }) => (
  // biome-ignore lint/security/noDangerouslySetInnerHtml: The renderer escapes the text before it writes a tag.
  <div className={cn("markdown", className)} dangerouslySetInnerHTML={{ __html: render(text, null) }} />
);
