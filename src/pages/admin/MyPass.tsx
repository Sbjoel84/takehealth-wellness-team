import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Empty, ErrorNote, Loaded, Rows, Title } from "@/components/ecosystem/common";
import { Card, CardContent } from "@/components/ui/card";
import { useLoad } from "@/hooks/useLoad";
import { dateText, errorText, timeText } from "@/services/ecosystem";
import { fitdeskApi, type FitdeskMe } from "@/services/fitdesk";

interface Shifts { staffCode: string | null; shiftStart: string; data: { id: string; checkInAt: string; checkOutAt: string | null; lateMinutes: number | null; autoClosed: boolean }[] }

const Pass = () => {
  const shifts = useLoad<Shifts>("/api/fitdesk/me/shifts");
  const [src, setSrc] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const refresh = () => fitdeskApi.pass()
      .then((p) => QRCode.toDataURL(p.token, { margin: 1, width: 360 }))
      .then((url) => { if (alive) { setSrc(url); setError(null); } })
      .catch((e) => alive && setError(errorText(e)));
    refresh();
    const timer = setInterval(refresh, 45_000);
    return () => { alive = false; clearInterval(timer); };
  }, []);
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Title title="My pass and shifts" subtitle="Show the QR code to the gate scanner. It changes every minute and works once." />
      <Card className="max-w-xs"><CardContent className="space-y-2 p-4 text-center">
        {error ? <ErrorNote>{error}</ErrorNote> : src && <img src={src} alt="My staff pass QR code" className="mx-auto h-56 w-56 bg-white" />}
        {shifts.data && <p className="text-sm">Staff code {shifts.data.staffCode} · shift starts {shifts.data.shiftStart}</p>}
      </CardContent></Card>
      <Loaded state={shifts}>
        {({ data }) => data.length ? (
          <Rows head={["Date", "In", "Out", "Late"]}>
            {data.map((s) => (
              <tr key={s.id}><td>{dateText(s.checkInAt)}</td><td>{timeText(s.checkInAt)}</td><td>{s.checkOutAt ? timeText(s.checkOutAt) : s.autoClosed ? "Not recorded" : "Still in"}</td><td>{s.lateMinutes ? `${s.lateMinutes} min` : "–"}</td></tr>
            ))}
          </Rows>
        ) : <Empty title="No clock-ins yet" />}
      </Loaded>
    </div>
  );
};

/** An account without a staff record, such as a website admin, has no pass or shifts to show. */
const MyPass = () => {
  const me = useLoad<FitdeskMe>("/api/fitdesk/me");
  return (
    <Loaded state={me}>
      {({ staffCode }) => staffCode ? <Pass /> : (
        <div className="p-6 lg:p-8"><Empty title="This account has no staff record">Give it a role under Settings to get a staff code, a pass and a shift log.</Empty></div>
      )}
    </Loaded>
  );
};

export default MyPass;
