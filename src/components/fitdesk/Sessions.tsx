import { useState } from "react";
import { ClientPicker, type PickedClient } from "@/components/admin/ClientPicker";
import { Empty, Loaded, Rows, Text } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { useAction, useLoad } from "@/hooks/useLoad";
import { patch, post } from "@/services/ecosystem";
import { today, type Session } from "@/services/gym";

/** The day's personal-training schedule, and a logger for new sessions. */
export function Sessions() {
  const [day, setDay] = useState(today());
  const list = useLoad<Session[]>(`/api/fitdesk/sessions?day=${day}`);
  const [member, setMember] = useState<PickedClient | null>(null);
  const [f, setF] = useState({ startTime: "08:00", durationMin: "60", title: "", focus: "", notes: "" });
  const { busy, run } = useAction();
  const add = () => run(async () => {
    await post(`/api/fitdesk/members/${member!.id}/sessions`, {
      day, startTime: f.startTime, durationMin: Number(f.durationMin), title: f.title.trim(), focus: f.focus.trim() || undefined, notes: f.notes.trim() || undefined,
    });
    setF({ ...f, title: "", notes: "" });
    await list.reload();
  }, "Session saved");
  return (
    <div className="space-y-4">
      <div className="max-w-xs"><Text label="Day" type="date" value={day} onChange={(v) => v && setDay(v)} /></div>
      <div className="grid items-end gap-3 rounded-lg border p-4 sm:grid-cols-3">
        <div className="sm:col-span-3"><ClientPicker value={member} onChange={setMember} /></div>
        <Text label="Session" value={f.title} onChange={(title) => setF({ ...f, title })} />
        <Text label="Starts (24-hour)" value={f.startTime} onChange={(startTime) => setF({ ...f, startTime })} />
        <Text label="Minutes" inputMode="numeric" value={f.durationMin} onChange={(durationMin) => setF({ ...f, durationMin })} />
        <Text label="Focus" value={f.focus} onChange={(focus) => setF({ ...f, focus })} />
        <Text label="Notes and personal records" value={f.notes} onChange={(notes) => setF({ ...f, notes })} />
        <Button disabled={busy || !member || !f.title.trim()} onClick={add}>Save session</Button>
      </div>
      <Loaded state={list}>
        {(rows) => rows.length ? (
          <Rows head={["Time", "Member", "Session", "Coach", "Minutes", ""]}>
            {rows.map((s) => (
              <tr key={s.id}>
                <td>{s.startTime}</td><td>{s.member}</td><td>{s.title}{s.notes && <div className="text-xs text-muted-foreground">{s.notes}</div>}</td><td>{s.trainer}</td><td>{s.durationMin}</td>
                <td className="text-right">{s.completed ? "Done" : <Button size="sm" variant="outline" onClick={() => run(async () => { await patch(`/api/fitdesk/sessions/${s.id}`, { completed: true }); await list.reload(); })}>Mark done</Button>}</td>
              </tr>
            ))}
          </Rows>
        ) : <Empty title="No sessions on this day" />}
      </Loaded>
    </div>
  );
}
