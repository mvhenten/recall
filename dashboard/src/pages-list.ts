import {
  BarChart3Icon,
  BookmarkIcon,
  ClockIcon,
  DiscIcon,
  FileTextIcon,
  InboxIcon,
  KanbanIcon,
  ListChecksIcon,
  MessageSquareIcon,
  SparklesIcon,
  TagIcon,
} from "lucide-react";

export const WORK_ROUTE_ID = "/_work";

export const PM_TABS = [
  { to: "/", label: "Work", icon: KanbanIcon },
  { to: "/inbox", label: "Inbox", icon: InboxIcon },
  { to: "/decisions", label: "Decisions", icon: ListChecksIcon },
] as const;

// Every page the sidebar and the quick switcher offer, in the order the sidebar draws them.
export const PAGES = [
  ...PM_TABS,
  { to: "/sessions", label: "Sessions", icon: DiscIcon },
  { to: "/board", label: "Board", icon: MessageSquareIcon },
  { to: "/history", label: "History", icon: ClockIcon },
  { to: "/memory", label: "Memory", icon: BookmarkIcon },
  { to: "/artifacts", label: "Artifacts", icon: FileTextIcon },
  { to: "/stats", label: "Stats", icon: BarChart3Icon },
  { to: "/insights", label: "Insights", icon: SparklesIcon },
  { to: "/labels", label: "Labels", icon: TagIcon },
] as const;
