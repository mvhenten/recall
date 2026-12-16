import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

export type Crumb = { label: string; to: string };

// A page header, only for what the layout does not already show. On a detail page it is the title
// bar: the title with the trail under it, then the page's views, and the actions on the right. Phones
// leave the trail out and put the views on their own line.
export function PageHeader({
  title,
  badge,
  trail = [],
  views,
  className,
  children,
}: {
  title: string;
  badge?: ReactNode;
  trail?: Crumb[];
  views?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-6 gap-y-3 @md:flex-nowrap", className)}>
      <div className="grid min-w-0 gap-0.5">
        <h1 className="flex items-center gap-2 text-base font-title @md:text-xl">
          <span className="truncate">{title}</span>
          {badge}
        </h1>
        {trail.length > 0 && (
          <Breadcrumb className="hidden overflow-hidden @md:block">
            <BreadcrumbList className="flex-nowrap text-xs whitespace-nowrap">
              {trail.map((crumb) => (
                <span key={crumb.label} className="contents">
                  <BreadcrumbItem>
                    <BreadcrumbLink render={<Link to={crumb.to} />}>{crumb.label}</BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator />
                </span>
              ))}
              <BreadcrumbItem>
                <BreadcrumbPage>{title}</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        )}
      </div>
      {views && <div className="order-last w-full @md:order-none @md:w-auto @md:shrink-0">{views}</div>}
      {children && <div className="ml-auto flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  );
}
