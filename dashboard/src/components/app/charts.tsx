import { type ReactNode, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ReferenceArea,
  XAxis,
  YAxis,
} from "recharts";

import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import type { Schemas } from "@/lib/api.ts";

type RhythmCell = Schemas["RhythmCell"];

export const SERIES = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)"];

export interface Band {
  key: string;
  label: string;
  color: string;
}

export type Row = Record<string, number | string>;

const axis = { stroke: "var(--fabric-axis)", tick: { fill: "var(--fabric-dim)", fontSize: 11 }, tickLine: false };

export const Legend = ({ bands }: { bands: Band[] }) => (
  <p className="flex flex-wrap gap-3 text-xs text-muted-foreground">
    {bands.map((band) => (
      <span key={band.key} className="flex items-center gap-1">
        <i className="inline-block size-2.5 rounded-sm" style={{ background: band.color }} />
        {band.label}
      </span>
    ))}
  </p>
);

export type DayRange = { from: string; to: string };

type Drag = { start: string; end: string } | null;

// Dragging across a time chart picks the days under the drag; letting go hands them to the page,
// which keeps the one range every time chart on the page shares.
const useDragZoom = (onZoom: (range: DayRange) => void) => {
  const [drag, setDrag] = useState<Drag>(null);
  const label = (state: { activeLabel?: string | number }): string | undefined =>
    state.activeLabel === undefined ? undefined : String(state.activeLabel);
  return {
    handlers: {
      onMouseDown: (state: { activeLabel?: string | number }) => {
        const at = label(state);
        if (at !== undefined) setDrag({ start: at, end: at });
      },
      onMouseMove: (state: { activeLabel?: string | number }) => {
        const at = label(state);
        if (drag !== null && at !== undefined) setDrag({ ...drag, end: at });
      },
      onMouseUp: () => {
        if (drag !== null && drag.start !== drag.end) {
          const [from, to] = [drag.start, drag.end].sort();
          if (from !== undefined && to !== undefined) onZoom({ from, to });
        }
        setDrag(null);
      },
    },
    selection: drag !== null && (
      <ReferenceArea x1={drag.start} x2={drag.end} fill="var(--fabric-accent)" fillOpacity={0.12} />
    ),
  };
};

const bucketLabel = (value: string): string => value.slice(5);

export const StackedBars = ({
  rows,
  bands,
  format,
  label,
  onZoom,
}: {
  rows: Row[];
  bands: Band[];
  format: (value: number) => string;
  label: string;
  onZoom?: (range: DayRange) => void;
}) => {
  const zoom = useDragZoom(onZoom ?? (() => {}));
  return (
    <ChartContainer config={{}} role="img" aria-label={label} className="aspect-auto h-48 w-full">
      <BarChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} {...(onZoom ? zoom.handlers : {})}>
        <CartesianGrid vertical={false} stroke="var(--fabric-grid)" />
        <XAxis dataKey="bucket" {...axis} tickFormatter={bucketLabel} />
        <YAxis {...axis} width={64} tickFormatter={format} />
        <ChartTooltip content={<ChartTooltipContent formatter={(value) => format(Number(value))} />} />
        {bands.map((band, index) => (
          <Bar
            key={band.key}
            dataKey={band.key}
            name={band.label}
            stackId="one"
            fill={band.color}
            stroke="var(--fabric-surface)"
            strokeWidth={1}
            radius={index === bands.length - 1 ? [4, 4, 0, 0] : 0}
          />
        ))}
        {zoom.selection}
      </BarChart>
    </ChartContainer>
  );
};

export const StackedArea = ({
  rows,
  bands,
  format,
  label,
  onZoom,
}: {
  rows: Row[];
  bands: Band[];
  format: (value: number) => string;
  label: string;
  onZoom: (range: DayRange) => void;
}) => {
  const zoom = useDragZoom(onZoom);
  return (
    <ChartContainer config={{}} role="img" aria-label={label} className="aspect-auto h-48 w-full">
      <AreaChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} {...zoom.handlers}>
        <CartesianGrid vertical={false} stroke="var(--fabric-grid)" />
        <XAxis dataKey="bucket" {...axis} tickFormatter={bucketLabel} />
        <YAxis {...axis} width={64} tickFormatter={format} />
        <ChartTooltip content={<ChartTooltipContent formatter={(value) => format(Number(value))} />} />
        {bands.map((band) => (
          <Area
            key={band.key}
            dataKey={band.key}
            name={band.label}
            stackId="one"
            type="monotone"
            fill={band.color}
            fillOpacity={0.45}
            stroke={band.color}
            strokeWidth={2}
          />
        ))}
        {zoom.selection}
      </AreaChart>
    </ChartContainer>
  );
};

export const MiniBars = ({
  rows,
  format,
  label,
  onZoom,
}: {
  rows: Array<{ bucket: string; value: number }>;
  format: (value: number) => string;
  label: string;
  onZoom: (range: DayRange) => void;
}) => {
  const zoom = useDragZoom(onZoom);
  return (
    <ChartContainer config={{}} role="img" aria-label={label} className="aspect-auto h-24 w-full">
      <BarChart data={rows} margin={{ top: 2, right: 0, bottom: 0, left: 0 }} {...zoom.handlers}>
        <ChartTooltip content={<ChartTooltipContent formatter={(value) => format(Number(value))} />} />
        <Bar dataKey="value" name={label} fill="var(--chart-1)" fillOpacity={0.7} radius={[4, 4, 0, 0]} />
        {zoom.selection}
      </BarChart>
    </ChartContainer>
  );
};

export const Donut = ({
  slices,
  hero,
  sub,
  label,
  format,
}: {
  slices: Array<Band & { value: number }>;
  hero: string;
  sub: string;
  label: string;
  format: (value: number) => string;
}) => (
  <div className="relative size-44">
    <ChartContainer config={{}} role="img" aria-label={label} className="aspect-auto size-full">
      <PieChart>
        <ChartTooltip content={<ChartTooltipContent hideLabel formatter={(value) => format(Number(value))} />} />
        <Pie
          data={slices}
          dataKey="value"
          nameKey="label"
          innerRadius="62%"
          outerRadius="100%"
          stroke="var(--fabric-surface)"
          strokeWidth={2}
          isAnimationActive={false}
        >
          {slices.map((slice) => (
            <Cell key={slice.key} fill={slice.color} />
          ))}
        </Pie>
      </PieChart>
    </ChartContainer>
    <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
      <strong className="text-lg">{hero}</strong>
      <span className="text-xs text-muted-foreground">{sub}</span>
    </div>
  </div>
);

// A bar per entry, its value written beside it, so a reader never has to match a length to an axis.
export const HorizontalBars = ({
  rows,
  label,
  max,
}: {
  rows: Array<{ label: string; title: string; value: number; text: string }>;
  label: string;
  max?: number;
}) => {
  const top = max ?? Math.max(...rows.map((row) => row.value), 0);
  return (
    <ul aria-label={label} className="grid gap-1.5 text-sm">
      {rows.map((row) => (
        <li key={row.label} title={row.title} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-2">
          <span className="truncate text-muted-foreground">{row.label}</span>
          <span className="h-2 rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-(--chart-1) opacity-70"
              style={{ width: `${top === 0 ? 0 : (row.value / top) * 100}%` }}
            />
          </span>
          <span className="tabular-nums">{row.text}</span>
        </li>
      ))}
    </ul>
  );
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const heat = (level: number): string =>
  level === 0
    ? "var(--fabric-surface2)"
    : `color-mix(in srgb, var(--fabric-chart-1) ${level * 18}%, var(--fabric-surface2))`;

// Sessions by weekday and hour, on one hue.
export const Heatmap = ({ cells, label }: { cells: RhythmCell[]; label: string }) => {
  const top = Math.max(...cells.map((cell) => cell.sessions), 0);
  const count = (weekday: number, hour: number): number =>
    cells.find((cell) => cell.weekday === weekday && cell.hour === hour)?.sessions ?? 0;
  const step = (sessions: number): string =>
    sessions === 0 || top === 0 ? heat(0) : heat(Math.min(5, Math.ceil((sessions / top) * 5)));
  return (
    <div role="img" aria-label={label} className="grid gap-[2px] overflow-x-auto text-[10px] text-muted-foreground">
      {WEEKDAYS.map((name, weekday) => (
        <div key={name} className="grid grid-cols-[2.5rem_repeat(24,minmax(10px,1fr))] gap-[2px]">
          <span>{name}</span>
          {Array.from({ length: 24 }, (_, hour) => {
            const sessions = count(weekday, hour);
            return (
              <span
                key={`${name}-${String(hour)}`}
                title={`${name} ${String(hour).padStart(2, "0")}:00 · ${sessions} sessions`}
                className="h-3.5 rounded-[2px]"
                style={{ background: step(sessions) }}
              />
            );
          })}
        </div>
      ))}
      <p className="mt-1 flex items-center gap-1">
        fewer
        {[0, 1, 2, 3, 4, 5].map((level) => (
          <i key={level} className="inline-block size-2.5 rounded-[2px]" style={{ background: heat(level) }} />
        ))}
        more
      </p>
    </div>
  );
};

export const Tile = ({ label, value, note }: { label: string; value: ReactNode; note: ReactNode }) => (
  <div className="grid gap-1 rounded-2xl bg-card p-5 shadow-soft">
    <span className="text-[13px] text-muted-foreground">{label}</span>
    <span className="text-[1.65rem] leading-tight font-title tabular-nums">{value}</span>
    <span className="text-xs">{note}</span>
  </div>
);
