import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Download, ShieldAlert } from "lucide-react";
import { BusyHours } from "@/components/fitdesk/BusyHours";
import { Choice, Empty, Loaded, Rows, Status, Text } from "@/components/ecosystem/common";
import { MonthCalendar } from "@/components/fitdesk/MonthCalendar";
import { PageHead, Pills, panel, primary } from "@/components/fitdesk/ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAction, useLoad } from "@/hooks/useLoad";
import { useStaffAccess } from "@/hooks/useStaffAccess";
import { useAuth } from "@/hooks/useAuth";
import { dateText, post, put, remove, timeText, words } from "@/services/ecosystem";
import { downloadCsv, today, type Board } from "@/services/gym";

const at = (v: string | null) => (v ? timeText(v) : "–");

function DayBoard({ canPunch, canManage }: { canPunch: boolean; canManage: boolean }) {
  const [day, setDay] = useState(today());
  const [find, setFind] = useState("");
  const board = useLoad<Board>(`/api/fitdesk/attendance/board?day=${day}`);
  const { busy, run } = useAction();
  const punch = (body: object, done: string) => run(async () => { await post("/api/fitdesk/attendance/punch", body); await board.reload(); }, done);
  const live = canPunch && day === today();
  const exportCsv = (b: Board) => downloadCsv(`attendance-${b.day}.csv`, [
    ["Type", "Name", "Status", "In", "Out", "Minutes", "Late minutes"],
    ...b.staff.map((s) => ["Staff", s.name, s.status, at(s.checkInAt), at(s.checkOutAt), s.minutes, s.lateMinutes]),
    ...b.members.map((m) => ["Member", m.name, m.status, at(m.checkInAt), at(m.checkOutAt), m.minutes, null]),
  ]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Text label="Day" type="date" value={day} max={today()} onChange={(v) => v && setDay(v)} />
        <Text label="Find a person" value={find} onChange={setFind} />
        {board.data && <Button variant="outline" onClick={() => exportCsv(board.data!)}><Download className="mr-2 h-4 w-4" />Export CSV</Button>}
        {canManage && day === today() && (
          <Button variant="outline" disabled={busy} onClick={() => run(() => post("/api/fitdesk/attendance/audit"), "Absence check run. Managers were told of anyone late or absent.")}>
            <ShieldAlert className="mr-2 h-4 w-4" />Run absence check
          </Button>
        )}
      </div>
      <Loaded state={board}>
        {(b) => {
          const q = find.trim().toLowerCase();
          const staff = b.staff.filter((s) => s.name.toLowerCase().includes(q));
          const members = b.members.filter((m) => `${m.name} ${m.memberNumber ?? ""}`.toLowerCase().includes(q));
          const tiles: [string, number][] = [
            ["Members present", b.members.filter((m) => m.status === "PRESENT").length],
            ["Members not in", b.members.filter((m) => m.status !== "PRESENT").length],
            ["Currently inside", b.members.filter((m) => m.inside).length],
            ["Staff late", b.staff.filter((s) => s.status === "LATE").length],
            ["Staff absent", b.staff.filter((s) => s.status === "ABSENT").length],
          ];
          return (
            <div className="space-y-6">
              {b.holiday && <p className="rounded-md bg-sky-100 p-3 text-sm text-sky-900">Holiday: {b.holiday}. Nobody is marked absent.</p>}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                {tiles.map(([label, value]) => <Card key={label}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="text-2xl font-bold">{value}</p></CardContent></Card>)}
              </div>
              <section className="space-y-2">
                <h2 className="font-semibold">Staff</h2>
                {staff.length ? (
                  <Rows head={["Name", "Role", "Shift", "In", "Out", "Status", ""]}>
                    {staff.map((s) => (
                      <tr key={s.userId}>
                        <td>{s.name}</td><td>{words(s.role)}</td><td>{s.shiftStart}</td><td>{at(s.checkInAt)}</td><td>{s.inside ? "In" : at(s.checkOutAt)}</td>
                        <td><Status value={s.status} />{s.status === "LATE" && <span className="ml-1 text-xs">{s.lateMinutes} min</span>}</td>
                        <td className="text-right">{live && <Button size="sm" variant="outline" disabled={busy} onClick={() => punch({ userId: s.userId }, `${s.name} recorded`)}>{s.inside ? "Clock out" : "Clock in"}</Button>}</td>
                      </tr>
                    ))}
                  </Rows>
                ) : <Empty title="No staff to show" />}
              </section>
              <section className="space-y-2">
                <h2 className="font-semibold">Members with a running membership</h2>
                {members.length ? (
                  <Rows head={["Name", "Member no.", "In", "Out", "Status", "Expires", ""]}>
                    {members.map((m) => (
                      <tr key={m.patientId}>
                        <td><Link className="font-medium underline-offset-2 hover:underline" to={`/admin/gym/members/${m.patientId}`}>{m.name}</Link></td>
                        <td>{m.memberNumber ?? "–"}</td><td>{at(m.checkInAt)}</td><td>{m.inside ? "In" : at(m.checkOutAt)}</td><td><Status value={m.status} /></td>
                        <td>{m.expiresAt ? dateText(m.expiresAt) : "–"}</td>
                        <td className="text-right">{live && <Button size="sm" variant="outline" disabled={busy} onClick={() => punch({ patientId: m.patientId }, `${m.name} recorded`)}>{m.inside ? "Check out" : "Check in"}</Button>}</td>
                      </tr>
                    ))}
                  </Rows>
                ) : <Empty title="No members to show" />}
              </section>
            </div>
          );
        }}
      </Loaded>
    </div>
  );
}

function Holidays({ canManage }: { canManage: boolean }) {
  const list = useLoad<{ day: string; name: string }[]>("/api/fitdesk/holidays");
  const [day, setDay] = useState(today());
  const [name, setName] = useState("");
  const { busy, run } = useAction();
  return (
    <div className="max-w-xl space-y-4">
      {canManage && (
        <div className="flex flex-wrap items-end gap-3">
          <Text label="Day" type="date" value={day} onChange={setDay} />
          <Text label="Name" value={name} onChange={setName} />
          <Button disabled={busy || !name.trim() || !day} onClick={() => run(async () => { await put(`/api/fitdesk/holidays/${day}`, { name: name.trim() }); setName(""); await list.reload(); }, "Holiday saved")}>Add holiday</Button>
        </div>
      )}
      <Loaded state={list}>
        {(rows) => rows.length ? (
          <Rows head={["Day", "Name", ""]}>
            {rows.map((h) => (
              <tr key={h.day}><td>{dateText(h.day)}</td><td>{h.name}</td>
                <td className="text-right">{canManage && <Button size="sm" variant="ghost" onClick={() => run(async () => { await remove(`/api/fitdesk/holidays/${h.day}`); await list.reload(); })}>Remove</Button>}</td></tr>
            ))}
          </Rows>
        ) : <Empty title="No holidays recorded" />}
      </Loaded>
    </div>
  );
}

/** One member's month at a time. */
function ClientCalendar() {
  const board = useLoad<Board>(`/api/fitdesk/attendance/board?day=${today()}`);
  const [picked, setPicked] = useState("");
  return (
    <Loaded state={board}>
      {({ members }) => {
        const id = members.some((m) => m.patientId === picked) ? picked : members[0]?.patientId;
        return (
          <div className={`${panel} p-6 md:p-8`}>
            <h2 className="text-center text-xl font-black">Attendance Contribution Calendar</h2>
            {id ? (
              <div className="mx-auto mt-5 max-w-xl space-y-4">
                <Choice label="Client" value={id} onChange={setPicked} options={members.map((m) => [m.patientId, `${m.name}${m.memberNumber ? ` (${m.memberNumber})` : ""}`])} />
                <MonthCalendar key={id} path={`/api/fitdesk/members/${id}/calendar`} />
              </div>
            ) : (
              <p className="mt-2 text-center text-xs text-muted-foreground">No clients onboarded yet. Once a client has a running membership, their daily presence, times and hours logged appear here.</p>
            )}
          </div>
        );
      }}
    </Loaded>
  );
}

type View = "calendar" | "report" | "busy" | "holidays";

const Attendance = () => {
  const { isAdmin } = useAuth();
  const { pages } = useStaffAccess();
  const canManage = isAdmin || pages.includes("attendance.manage");
  const canPunch = canManage || pages.includes("attendance.kiosk");
  const asked = useSearchParams()[0].get("view");
  const [view, setView] = useState<View>(asked === "report" ? "report" : "calendar");
  const board = useLoad<Board>(`/api/fitdesk/attendance/board?day=${today()}`);
  const alerts = board.data?.staff.filter((s) => s.status === "LATE" || s.status === "ABSENT").length ?? 0;
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <PageHead title="Attendance, Absenteeism & Staff Punctuality" subtitle="Live client presence matrix, daily client absenteeism alerts, and staff late-coming reports">
        <div className="rounded-xl border border-border bg-card p-1">
          <Pills<View> value={view} onChange={setView} options={[
            ["calendar", "Client Calendar"],
            ["report", <>Absenteeism &amp; Late Report{alerts > 0 && <span className="rounded-full bg-rose-500 px-1.5 text-[10px] text-white">{alerts}</span>}</>],
            ["busy", "Busy Hours"],
            ["holidays", "Holidays"],
          ]} />
        </div>
        {canPunch && <Link to="/fitdesk/station" className={primary}>Scan Punch</Link>}
      </PageHead>
      {view === "calendar" && <ClientCalendar />}
      {view === "report" && <DayBoard canPunch={canPunch} canManage={canManage} />}
      {view === "busy" && <BusyHours />}
      {view === "holidays" && <Holidays canManage={canManage} />}
    </div>
  );
};

export default Attendance;
