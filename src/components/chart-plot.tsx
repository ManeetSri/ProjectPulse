"use client";
import { useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button, Card, Empty } from "./ui";

type Datum = Record<string, string | number | null>;
export type Series = { key: string; label: string; dashed?: boolean };

type Props = {
  title: string;
  /** Caveats about what is counted. Shown under the chart. */
  note?: ReactNode;
  data: Datum[];
  xKey: string;
  xLabel: string;
  series: Series[];
  /** "bars" = horizontal bars for named categories, "columns" and "lines" run along an x axis. */
  kind: "bars" | "columns" | "lines";
  empty?: string;
};

// Slots are assigned in fixed order from a palette validated for both themes.
const color = (i: number) => `var(--series-${i + 1})`;
const axis = { stroke: "var(--border)", tick: { fill: "var(--muted)", fontSize: 12 }, tickLine: false } as const;
const tooltip = {
  contentStyle: { background: "var(--elevated)", border: "1px solid var(--border-strong)", borderRadius: 8, fontSize: 12, boxShadow: "var(--shadow-pop)" },
  labelStyle: { color: "var(--text)", fontWeight: 600 },
  itemStyle: { color: "var(--text)" },
  cursor: { fill: "var(--hover)", stroke: "var(--border-strong)" },
} as const;
const legend = <Legend iconSize={9} wrapperStyle={{ fontSize: 12 }} formatter={(v: string) => <span style={{ color: "var(--muted)" }}>{v}</span>} />;

/** A chart with a hover layer and an equivalent table view. */
export function Chart({ title, note, data, xKey, xLabel, series, kind, empty }: Props) {
  const [table, setTable] = useState(false);
  const none = data.length === 0 || data.every((d) => series.every((s) => !d[s.key]));
  const height = kind === "bars" ? Math.max(140, data.length * (series.length * 16 + 18) + 40) : 240;
  return (
    <Card title={title} actions={!none && <Button variant="ghost" small aria-pressed={table} onClick={() => setTable(!table)}>{table ? "View chart" : "View data"}</Button>}>
      {none ? <Empty compact title={empty ?? "No data for this selection"} /> : table ? (
        <div className="max-h-72 overflow-auto">
          <table className="table">
            <thead><tr><th>{xLabel}</th>{series.map((s) => <th key={s.key}>{s.label}</th>)}</tr></thead>
            <tbody>{data.map((d, i) => <tr key={i}><td>{d[xKey]}</td>{series.map((s) => <td key={s.key} className="tabular-nums">{d[s.key] ?? "—"}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <>
        {/* Screen readers get the figures; the drawing itself is decorative to them. */}
        <table className="sr-only"><caption>{title}</caption>
          <thead><tr><th scope="col">{xLabel}</th>{series.map((s) => <th scope="col" key={s.key}>{s.label}</th>)}</tr></thead>
          <tbody>{data.map((d, i) => <tr key={i}><th scope="row">{d[xKey]}</th>{series.map((s) => <td key={s.key}>{d[s.key] ?? "no value"}</td>)}</tr>)}</tbody>
        </table>
        {/* The picture is decoration for a screen reader, so nothing in it takes focus; "View data" has the figures. */}
        <div style={{ height }} aria-hidden>
          <ResponsiveContainer width="100%" height="100%">
            {kind === "lines" ? (
              <LineChart accessibilityLayer={false} data={data} margin={{ top: 6, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey={xKey} {...axis} minTickGap={16} />
                <YAxis {...axis} axisLine={false} allowDecimals={false} />
                <Tooltip {...tooltip} />
                {series.length > 1 && legend}
                {series.map((s, i) => <Line key={s.key} dataKey={s.key} name={s.label} stroke={color(i)} strokeWidth={2} strokeDasharray={s.dashed ? "5 4" : undefined} dot={false} activeDot={{ r: 4, stroke: "var(--surface)", strokeWidth: 2 }} isAnimationActive={false} />)}
              </LineChart>
            ) : kind === "columns" ? (
              <BarChart accessibilityLayer={false} data={data} margin={{ top: 6, right: 12, left: -16, bottom: 0 }} barGap={2}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey={xKey} {...axis} minTickGap={8} />
                <YAxis {...axis} axisLine={false} allowDecimals={false} />
                <Tooltip {...tooltip} />
                {series.length > 1 && legend}
                {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={color(i)} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />)}
              </BarChart>
            ) : (
              <BarChart accessibilityLayer={false} data={data} layout="vertical" margin={{ top: 0, right: 28, left: 8, bottom: 0 }} barGap={2}>
                <XAxis type="number" hide allowDecimals={false} />
                <YAxis type="category" dataKey={xKey} {...axis} axisLine={false} width={120} interval={0} />
                <Tooltip {...tooltip} />
                {series.length > 1 && legend}
                {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={color(i)} radius={[0, 4, 4, 0]} maxBarSize={14} isAnimationActive={false} label={{ position: "right", fill: "var(--muted)", fontSize: 12 }} />)}
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
        </>
      )}
      {note && <p className="mt-2 text-xs text-muted">{note}</p>}
    </Card>
  );
}
