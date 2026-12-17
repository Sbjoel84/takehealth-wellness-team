import type { ReactNode } from "react";

/** The look shared by the FitDesk screens. */
export const panel = "rounded-3xl border border-border bg-card";
export const tile = "rounded-2xl border border-border bg-card p-5";
export const primary = "inline-flex items-center gap-2 rounded-xl bg-[#15803D] px-4 py-2 text-xs font-bold text-white hover:bg-[#166534] disabled:opacity-60";
export const secondary = "inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-bold hover:border-[#82C326] disabled:opacity-60";
export const accent = "text-[#15803D] dark:text-[#82C326]";

export const PageHead = ({ title, subtitle, children }: { title: string; subtitle: string; children?: ReactNode }) => (
  <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
    <div>
      <h1 className="text-2xl font-black tracking-tight">{title}</h1>
      <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
    </div>
    {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
  </div>
);

export const Kpi = ({ label, value, note, valueClass = "" }: { label: string; value: ReactNode; note: ReactNode; valueClass?: string }) => (
  <div className={tile}>
    <span className="text-xs font-bold uppercase text-muted-foreground">{label}</span>
    <p className={`mt-1 text-3xl font-black ${valueClass}`}>{value}</p>
    <div className={`mt-1 text-[11px] font-bold ${accent}`}>{note}</div>
  </div>
);

/** A row of choices where one is picked. */
export function Pills<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, ReactNode][] }) {
  return (
    <div className="flex w-full items-center gap-1.5 overflow-x-auto sm:w-auto">
      {options.map(([key, label]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
          className={`flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold ${value === key ? "bg-[#15803D] text-white" : "bg-muted text-muted-foreground hover:text-foreground"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** A full-width table inside a rounded card, with an optional line for when there is nothing. */
export function DataTable({ head, empty, children, title }: { head: string[]; empty?: string | false; children?: ReactNode; title?: ReactNode }) {
  return (
    <div className={`${panel} overflow-hidden`}>
      {title && <div className="flex items-center gap-2 border-b border-border bg-muted/60 px-6 py-4 text-sm font-extrabold">{title}</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border bg-muted/60 text-[10px] font-extrabold uppercase tracking-wider text-muted-foreground">
            <tr>{head.map((h, i) => <th key={i} className={`px-3 py-3.5 first:pl-6 last:pr-6 ${i === head.length - 1 ? "text-right" : ""}`}>{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-border font-medium [&_td]:px-3 [&_td]:py-3.5 [&_td:first-child]:pl-6 [&_td:last-child]:pr-6">
            {empty ? <tr><td colSpan={head.length} className="text-center !py-10 text-muted-foreground">{empty}</td></tr> : children}
          </tbody>
        </table>
      </div>
    </div>
  );
}
