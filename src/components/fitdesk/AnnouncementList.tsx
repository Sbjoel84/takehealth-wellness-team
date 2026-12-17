import { Empty, Loaded } from "@/components/ecosystem/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAction, useLoad } from "@/hooks/useLoad";
import { dateText, remove, words } from "@/services/ecosystem";
import type { Announcement } from "@/services/gym";

export function AnnouncementList({ canWithdraw = false, limit }: { canWithdraw?: boolean; limit?: number }) {
  const list = useLoad<Announcement[]>("/api/fitdesk/announcements");
  const { run } = useAction();
  return (
    <Loaded state={list}>
      {(rows) => rows.length ? (
        <div className="space-y-3">
          {rows.slice(0, limit).map((a) => (
            <Card key={a.id}><CardContent className="space-y-1 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold">{a.title}</h3>
                <Badge variant={a.priority === "URGENT" ? "destructive" : "secondary"}>{words(a.priority)}</Badge>
                {canWithdraw && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => run(async () => { await remove(`/api/fitdesk/announcements/${a.id}`); await list.reload(); }, "Withdrawn")}>Withdraw</Button>}
              </div>
              <p className="whitespace-pre-line text-sm">{a.message}</p>
              <p className="text-xs text-muted-foreground">{a.by} · {dateText(a.at)}</p>
            </CardContent></Card>
          ))}
        </div>
      ) : <Empty title="No official announcements" />}
    </Loaded>
  );
}
