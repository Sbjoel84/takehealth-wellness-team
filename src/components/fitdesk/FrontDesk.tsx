import { Link } from "react-router-dom";
import { Kpi, panel } from "@/components/fitdesk/ui";
import { useLoad } from "@/hooks/useLoad";

interface Desk {
  checkInsToday: number; inside: number; activeMembers: number;
  expiringSoon: { patientId: string; name: string; phone: string | null; remainingDays: number }[];
}

/** What the desk needs at a glance. Reloads each time the page is opened. */
export function FrontDesk() {
  const { data } = useLoad<Desk>("/api/fitdesk/front-desk");
  if (!data) return null;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi label="Check-ins Today" value={data.checkInsToday} note="Members arrived" />
        <Kpi label="Inside Now" value={data.inside} note="Not yet checked out" />
        <Kpi label="Active Members" value={data.activeMembers} note="Running memberships" />
        <Kpi label="Expiring in 3 Days" value={data.expiringSoon.length} note="Remind them to renew" />
      </div>
      {data.expiringSoon.length > 0 && (
        <div className={`${panel} flex flex-wrap gap-2 p-4 text-xs`}>
          {data.expiringSoon.map((m) => (
            <Link key={m.patientId} to={`/admin/gym/members/${m.patientId}`} className="rounded-xl border border-orange-500/40 bg-orange-500/5 px-3 py-1.5 font-semibold">
              {m.name} · {m.remainingDays} day(s){m.phone ? ` · ${m.phone}` : ""}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
