import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Loaded } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { useLoad } from "@/hooks/useLoad";
import { timeText } from "@/services/ecosystem";
import { today, type MonthVisits } from "@/services/gym";

const step = (month: string, by: number) => {
  const d = new Date(`${month}-15T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
};

/** A month of attendance: present, absent, holiday, or not yet. `path` is the calendar endpoint. */
export function MonthCalendar({ path }: { path: string }) {
  const [month, setMonth] = useState(today().slice(0, 7));
  const state = useLoad<MonthVisits>(`${path}?month=${month}`);
  const first = new Date(`${month}-01T00:00:00Z`);
  const lead = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Button size="sm" variant="outline" aria-label="Previous month" onClick={() => setMonth(step(month, -1))}><ChevronLeft className="h-4 w-4" /></Button>
        <span className="font-medium">{first.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}</span>
        <Button size="sm" variant="outline" aria-label="Next month" onClick={() => setMonth(step(month, 1))}><ChevronRight className="h-4 w-4" /></Button>
      </div>
      <Loaded state={state}>
        {(data) => (
          <>
            <div className="grid grid-cols-7 gap-1 text-center text-xs">
              {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => <div key={d} className="font-medium text-muted-foreground">{d}</div>)}
              {Array.from({ length: lead }, (_, i) => <div key={`x${i}`} />)}
              {Array.from({ length: days }, (_, i) => {
                const stamp = `${month}-${String(i + 1).padStart(2, "0")}`;
                const visits = data.visits.filter((v) => v.day === stamp);
                const holiday = data.holidays.find((h) => h.day === stamp);
                const absent = !visits.length && !holiday && stamp < today() && (!data.joinedOn || stamp >= data.joinedOn);
                const tone = visits.length ? "bg-emerald-600 text-white" : holiday ? "bg-sky-100 text-sky-900" : absent ? "bg-red-50 text-red-700" : "bg-muted/50 text-muted-foreground";
                const title = visits.length ? visits.map((v) => `In ${timeText(v.checkInAt)}${v.checkOutAt ? `, out ${timeText(v.checkOutAt)}` : ""}`).join("; ") : holiday?.name ?? (absent ? "Absent" : "");
                return <div key={stamp} title={title} aria-label={`${stamp} ${title}`} className={`rounded-md py-2 ${tone}`}>{i + 1}</div>;
              })}
            </div>
            <p className="text-xs text-muted-foreground">{data.visits.length} visit{data.visits.length === 1 ? "" : "s"} this month. Green: present. Red: absent. Blue: holiday.</p>
          </>
        )}
      </Loaded>
    </div>
  );
}
