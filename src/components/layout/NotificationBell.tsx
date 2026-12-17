import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useLoad } from "@/hooks/useLoad";
import { post, whenText } from "@/services/ecosystem";
import type { Notice } from "@/services/operations";

const POLL_MS = 60_000; // checked once a minute; there is no live push yet

/** Notices for the signed-in person only: the server never takes a user id from the page. */
export function NotificationBell() {
  const navigate = useNavigate();
  const state = useLoad<{ unread: number; data: Notice[] }>("/api/fitdesk/notifications");
  const { reload } = state;
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) reload(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);
  const unread = state.data?.unread ?? 0;
  const open = async (n: Notice) => {
    if (!n.read) await post(`/api/fitdesk/notifications/${n.id}/read`).catch(() => {});
    reload();
    if (n.link) navigate(n.link);
  };
  return (
    <Popover onOpenChange={(o) => o && reload()}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="icon" aria-label={unread ? `${unread} unread notifications` : "Notifications"} className="relative">
          <Bell className="h-4 w-4" />
          {unread > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">{unread > 99 ? "99+" : unread}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <p className="text-sm font-semibold">Notifications</p>
          {unread > 0 && <button className="text-xs text-primary underline" onClick={async () => { await post("/api/fitdesk/notifications/read-all").catch(() => {}); reload(); }}>Mark all read</button>}
        </div>
        <ul className="max-h-96 divide-y overflow-y-auto">
          {state.data?.data.length ? state.data.data.map((n) => (
            <li key={n.id}>
              <button onClick={() => open(n)} className={`w-full px-4 py-3 text-left text-sm hover:bg-muted ${n.read ? "text-muted-foreground" : "font-medium"}`}>
                {n.title}{n.body && <span className="block text-xs font-normal text-muted-foreground">{n.body}</span>}
                <span className="block text-xs font-normal text-muted-foreground">{whenText(n.createdAt)}</span>
              </button>
            </li>
          )) : <li className="px-4 py-8 text-center text-sm text-muted-foreground">You are all caught up.</li>}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
