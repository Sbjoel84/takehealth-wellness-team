import { Loaded } from "@/components/ecosystem/common";
import { useLoad } from "@/hooks/useLoad";
import type { Traffic } from "@/services/gym";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HOURS = Array.from({ length: 18 }, (_, i) => i + 5); // 05:00 to 22:00

const SLOTS = Array.from({ length: 8 }, (_, i) => i * 2 + 6); // two hours each, 06:00 to 22:00
const two = (h: number) => String(h).padStart(2, "0");

export function BusyHours({ heatmapOnly = false }: { heatmapOnly?: boolean }) {
  const state = useLoad<Traffic>("/api/fitdesk/attendance/traffic");
  return (
    <Loaded state={state}>
      {(t) => {
        const slots = t.heatmap.map((day) => SLOTS.map((h) => day[h] + day[h + 1]));
        const max = Math.max(1, ...slots.flat());
        const peak = Math.max(1, ...t.today.checkIns, ...t.today.checkOuts);
        return (
          <div className="space-y-6">
            <section className="space-y-2">
              <h2 className="font-semibold">Busy hours, last {t.days} days</h2>
              <div className="overflow-x-auto">
                <table className="text-center text-xs">
                  <thead><tr><th />{SLOTS.map((h) => <th key={h} className="w-14 font-normal text-muted-foreground">{two(h)}–{two(h + 2)}</th>)}</tr></thead>
                  <tbody>
                    {DAYS.map((d, i) => (
                      <tr key={d}>
                        <th className="pr-2 text-left font-medium">{d}</th>
                        {SLOTS.map((h, j) => {
                          const n = slots[i][j];
                          return <td key={h} title={`${d} ${two(h)}:00–${two(h + 2)}:00, ${n} check-ins`} className="h-7 w-14 rounded border border-background" style={{ background: `rgba(8,105,56,${n ? 0.15 + (0.85 * n) / max : 0.05})`, color: n / max > 0.5 ? "white" : undefined }}>{n || ""}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            {!heatmapOnly && <section className="space-y-2">
              <h2 className="font-semibold">Today: arrivals and departures by hour</h2>
              <div className="flex h-36 items-end gap-1" role="img" aria-label="Arrivals and departures by hour today">
                {HOURS.map((h) => (
                  <div key={h} className="flex flex-1 flex-col items-center gap-1">
                    <div className="flex h-28 items-end gap-0.5">
                      <div title={`${h}:00 in: ${t.today.checkIns[h]}`} className="w-2 rounded-t bg-[#086938]" style={{ height: `${(t.today.checkIns[h] / peak) * 100}%` }} />
                      <div title={`${h}:00 out: ${t.today.checkOuts[h]}`} className="w-2 rounded-t bg-[#82C326]" style={{ height: `${(t.today.checkOuts[h] / peak) * 100}%` }} />
                    </div>
                    <span className="text-[10px] text-muted-foreground">{h}</span>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">Dark: arrivals. Light: departures.</p>
            </section>}
          </div>
        );
      }}
    </Loaded>
  );
}
