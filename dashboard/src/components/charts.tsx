import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { Schemas } from "../api";

type RhythmCell = Schemas["RhythmCell"];

// recall's chart tokens: four series in fixed order, the grid and axis inks, and the heat ramp.
// The four series in fixed order, softened toward the surface the way every tint in the app is.
const soft = (token: string): string => `color-mix(in srgb, var(${token}) 72%, var(--surface))`;

export const SERIES = [soft("--s1"), soft("--s2"), soft("--s3"), soft("--s4")];

export interface Band {
  key: string;
  label: string;
  color: string;
}

export type Row = Record<string, number | string>;

const axis = { stroke: "var(--axis)", tick: { fill: "var(--dim)", fontSize: 11 }, tickLine: false };

const tip = {
  contentStyle: {
    background: "var(--surface)",
    border: "0",
    borderRadius: 12,
    fontSize: 12,
    boxShadow: "var(--shadow-float)",
  },
  labelStyle: { color: "var(--ink)" },
  itemStyle: { color: "var(--ink)" },
  cursor: { fill: "var(--surface2)" },
};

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

export const StackedBars = ({
  rows,
  bands,
  format,
  label,
}: {
  rows: Row[];
  bands: Band[];
  format: (value: number) => string;
  label: string;
}) => (
  <div role="img" aria-label={label} className="h-48">
    <ResponsiveContainer>
      <BarChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--grid)" />
        <XAxis dataKey="bucket" {...axis} tickFormatter={(value: string) => value.slice(5)} />
        <YAxis {...axis} width={48} tickFormatter={format} />
        <Tooltip {...tip} formatter={(value) => format(Number(value))} />
        {bands.map((band, index) => (
          <Bar
            key={band.key}
            dataKey={band.key}
            name={band.label}
            stackId="one"
            fill={band.color}
            stroke="var(--surface)"
            strokeWidth={1}
            radius={index === bands.length - 1 ? [4, 4, 0, 0] : 0}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  </div>
);

export const StackedArea = ({
  rows,
  bands,
  format,
  label,
}: {
  rows: Row[];
  bands: Band[];
  format: (value: number) => string;
  label: string;
}) => (
  <div role="img" aria-label={label} className="h-48">
    <ResponsiveContainer>
      <AreaChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--grid)" />
        <XAxis dataKey="bucket" {...axis} tickFormatter={(value: string) => value.slice(5)} />
        <YAxis {...axis} width={48} tickFormatter={format} />
        <Tooltip {...tip} cursor={{ stroke: "var(--axis)" }} formatter={(value) => format(Number(value))} />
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
      </AreaChart>
    </ResponsiveContainer>
  </div>
);

export const MiniBars = ({
  rows,
  format,
  label,
}: {
  rows: Array<{ bucket: string; value: number }>;
  format: (value: number) => string;
  label: string;
}) => (
  <div role="img" aria-label={label} className="h-24">
    <ResponsiveContainer>
      <BarChart data={rows} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
        <Tooltip {...tip} formatter={(value) => format(Number(value))} />
        <Bar dataKey="value" name={label} fill={soft("--bar")} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  </div>
);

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
  <div role="img" aria-label={label} className="relative mx-auto size-44">
    <ResponsiveContainer>
      <PieChart>
        <Tooltip {...tip} formatter={(value) => format(Number(value))} />
        <Pie
          data={slices}
          dataKey="value"
          nameKey="label"
          innerRadius="62%"
          outerRadius="100%"
          stroke="var(--surface)"
          strokeWidth={2}
          isAnimationActive={false}
        >
          {slices.map((slice) => (
            <Cell key={slice.key} fill={slice.color} />
          ))}
        </Pie>
      </PieChart>
    </ResponsiveContainer>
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
              className="block h-full rounded-full"
              style={{ width: `${top === 0 ? 0 : (row.value / top) * 100}%`, background: soft("--s1") }}
            />
          </span>
          <span className="tabular-nums">{row.text}</span>
        </li>
      ))}
    </ul>
  );
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// Sessions by weekday and hour, on recall's one-hue heat ramp.
export const Heatmap = ({ cells, label }: { cells: RhythmCell[]; label: string }) => {
  const top = Math.max(...cells.map((cell) => cell.sessions), 0);
  const count = (weekday: number, hour: number): number =>
    cells.find((cell) => cell.weekday === weekday && cell.hour === hour)?.sessions ?? 0;
  const step = (sessions: number): string =>
    sessions === 0 || top === 0 ? "var(--h0)" : `var(--h${Math.min(5, Math.ceil((sessions / top) * 5))})`;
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
          <i key={level} className="inline-block size-2.5 rounded-[2px]" style={{ background: `var(--h${level})` }} />
        ))}
        more
      </p>
    </div>
  );
};
