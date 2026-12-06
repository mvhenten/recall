import {
  BarChart3Icon,
  BookmarkIcon,
  ClockIcon,
  DiscIcon,
  FileTextIcon,
  type LucideIcon,
  MessageSquareIcon,
  SparklesIcon,
  TagIcon,
} from "lucide-react";

export interface PageEntry {
  to: "/" | "/board" | "/history" | "/memory" | "/artifacts" | "/stats" | "/insights" | "/labels";
  label: string;
  icon: LucideIcon;
}

// Every page the sidebar and the quick switcher offer, in the order the sidebar draws them.
export const PAGES: PageEntry[] = [
  { to: "/", label: "Sessions", icon: DiscIcon },
  { to: "/board", label: "Board", icon: MessageSquareIcon },
  { to: "/history", label: "History", icon: ClockIcon },
  { to: "/memory", label: "Memory", icon: BookmarkIcon },
  { to: "/artifacts", label: "Artifacts", icon: FileTextIcon },
  { to: "/stats", label: "Stats", icon: BarChart3Icon },
  { to: "/insights", label: "Insights", icon: SparklesIcon },
  { to: "/labels", label: "Labels", icon: TagIcon },
];
