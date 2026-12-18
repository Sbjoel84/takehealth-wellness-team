import { useState } from "react";
import { AnnouncementList } from "@/components/fitdesk/AnnouncementList";
import { Choice, Text, Title } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/hooks/useAuth";
import { useAction } from "@/hooks/useLoad";
import { useStaffAccess } from "@/hooks/useStaffAccess";
import { post } from "@/services/ecosystem";

/** Write a circular and see the ones already out. */
export function Circulars() {
  const { isAdmin } = useAuth();
  const { pages } = useStaffAccess();
  const can = isAdmin || pages.includes("announcements.publish");
  const [f, setF] = useState({ title: "", message: "", priority: "STANDARD", audience: "ALL" });
  const [version, setVersion] = useState(0);
  const { busy, run } = useAction();
  return (
    <div className="space-y-6">
      {can && (
        <Card className="max-w-2xl"><CardContent className="space-y-4 p-4">
          <Text label="Subject" value={f.title} onChange={(title) => setF({ ...f, title })} />
          <Text label="Message" long value={f.message} onChange={(message) => setF({ ...f, message })} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Choice label="Priority" value={f.priority} onChange={(priority) => setF({ ...f, priority })} options={[["STANDARD", "Standard notice"], ["ADVISORY", "Operational advisory"], ["GOOD_NEWS", "Good news"], ["URGENT", "Urgent directive"]]} />
            <Choice label="Send to" value={f.audience} onChange={(audience) => setF({ ...f, audience })} options={[["ALL", "Everyone"], ["STAFF", "Staff only"], ["MEMBERS", "Members only"]]} />
          </div>
          <Button disabled={busy || !f.title.trim() || !f.message.trim()} onClick={() => run(async () => {
            await post("/api/fitdesk/announcements", f); setF({ ...f, title: "", message: "" }); setVersion((v) => v + 1);
          }, "Published")}>Publish</Button>
        </CardContent></Card>
      )}
      <AnnouncementList key={version} canWithdraw={can} />
    </div>
  );
};

const Announcements = () => (
  <div className="space-y-6 p-6 lg:p-8">
    <Title title="Official announcements" subtitle="Circulars to staff and members." />
    <Circulars />
  </div>
);

export default Announcements;
