import { useCallback, useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, Loader2, Mail, MessageSquare, Phone, Search } from "lucide-react";
import { MessageThread } from "@/components/MessageThread";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { ApiError } from "@/services/api";
import { dashboardService } from "@/services/dashboardService";
import { enquiryService, type Enquiry } from "@/services/enquiryService";
import { messagingService, type ChatClient, type Conversation } from "@/services/messagingService";

const problem = (err: unknown) =>
  err instanceof ApiError ? err.message : "That didn't work. Please try again.";
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Thread({ client, onBack, onActivity }: { client: ChatClient; onBack: () => void; onActivity: () => void }) {
  const load = useCallback(() => messagingService.messages(client.id), [client.id]);
  const send = useCallback((content: string) => messagingService.send(client.id, content), [client.id]);

  return (
    <>
      <div className="flex items-center gap-3 border-b p-4">
        <Button variant="ghost" size="icon" className="md:hidden" aria-label="Back to conversations" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{client.name}</p>
          <p className="truncate text-sm text-muted-foreground">
            {client.patient ? client.email : "Registration not approved yet"}
          </p>
        </div>
        {client.patient?.phone && (
          <Button variant="outline" size="icon" asChild>
            <a href={`tel:${client.patient.phone}`} aria-label={`Call ${client.name}`}><Phone className="h-4 w-4" /></a>
          </Button>
        )}
        <Button variant="outline" size="icon" asChild>
          <a href={`mailto:${client.email}`} aria-label={`Email ${client.name}`}><Mail className="h-4 w-4" /></a>
        </Button>
      </div>
      <MessageThread viewer="staff" load={load} send={send} onActivity={onActivity} emptyText="No messages yet. Write the first one." />
    </>
  );
}

function Conversations() {
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<ChatClient | null>(null);
  const [error, setError] = useState<string | null>(null);
  const term = search.trim();

  const load = useCallback(async () => {
    const { data } = await messagingService.conversations(term);
    setError(null);
    return data;
  }, [term]);

  useEffect(() => {
    let current = true;
    const refresh = () =>
      load()
        .then((data) => current && setConversations(data))
        .catch((err) => current && setError(problem(err)));
    // Wait for a pause in typing before searching.
    const first = setTimeout(refresh, term ? 300 : 0);
    const timer = setInterval(() => !document.hidden && refresh(), 30_000);
    return () => {
      current = false;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load, term]);

  // Opening a conversation marks it as read, so update the list as well.
  const onActivity = useCallback(() => {
    load().then(setConversations).catch(() => undefined);
  }, [load]);

  return (
    <div className="grid h-[calc(100vh-15rem)] min-h-[420px] gap-4 md:grid-cols-[20rem_1fr]">
      <Card className={`min-h-0 flex-col overflow-hidden ${selected ? "hidden md:flex" : "flex"}`}>
        <div className="relative border-b p-3">
          <Search className="absolute left-6 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Find a client" className="pl-9" placeholder="Find a client to write to" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {error && <p role="alert" className="p-4 text-sm text-destructive">{error}</p>}
          {!conversations && !error && <Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-muted-foreground" />}
          {conversations?.length === 0 && (
            <p className="p-6 text-center text-sm text-muted-foreground">
              {term ? "No client with a login matches." : "No messages yet. Search for a client to write to them."}
            </p>
          )}
          <ul className="divide-y">
            {conversations?.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setSelected(c)}
                  className={`w-full p-4 text-left transition-colors hover:bg-muted/50 ${selected?.id === c.id ? "bg-muted" : ""}`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className={`truncate ${c.unread ? "font-bold" : "font-medium"}`}>{c.name}</span>
                    {c.unread > 0 && <Badge aria-label={`${c.unread} unread`}>{c.unread}</Badge>}
                  </span>
                  <span className="mt-0.5 block truncate text-sm text-muted-foreground">
                    {c.lastMessage ? `${c.lastMessage.fromStaff ? "You: " : ""}${c.lastMessage.content}` : c.email}
                  </span>
                  {c.lastMessage && <span className="text-xs text-muted-foreground">{when(c.lastMessage.createdAt)}</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </Card>

      <Card className={`min-h-0 flex-col overflow-hidden ${selected ? "flex" : "hidden md:flex"}`}>
        {selected ? (
          <Thread key={selected.id} client={selected} onBack={() => setSelected(null)} onActivity={onActivity} />
        ) : (
          <div className="m-auto text-center text-muted-foreground">
            <MessageSquare className="mx-auto mb-3 h-10 w-10 opacity-30" />
            Choose a conversation
          </div>
        )}
      </Card>
    </div>
  );
}

function Enquiries({ onChange }: { onChange: () => void }) {
  const { toast } = useToast();
  const [status, setStatus] = useState("open");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ data: Enquiry[]; meta: { totalPages: number } } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setResult(await enquiryService.list({ page, status }));
    } catch (err) {
      setError(problem(err));
    }
  }, [page, status]);

  useEffect(() => {
    load();
  }, [load]);

  const setHandled = async (enquiry: Enquiry) => {
    try {
      await enquiryService.setHandled(enquiry.id, !enquiry.handledAt);
      toast({ title: enquiry.handledAt ? "Moved back to open" : "Marked as answered" });
      load();
      onChange();
    } catch (err) {
      toast({ title: problem(err), variant: "destructive" });
    }
  };

  return (
    <div className="space-y-4">
      <select
        aria-label="Show"
        className="h-10 rounded-md border border-input bg-background px-3 text-sm"
        value={status}
        onChange={(e) => {
          setPage(1);
          setStatus(e.target.value);
        }}
      >
        <option value="open">To answer</option>
        <option value="handled">Answered</option>
        <option value="all">All</option>
      </select>
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!result && !error && <Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-muted-foreground" />}
      {result?.data.length === 0 && <p className="py-8 text-center text-muted-foreground">No enquiries here.</p>}
      {result?.data.map((e) => (
        <Card key={e.id}>
          <CardContent className="space-y-3 pt-6">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold">{e.name}</p>
                <p className="text-sm text-muted-foreground">
                  <a className="underline" href={`mailto:${e.email}`}>{e.email}</a>
                  {e.phone && <> · <a className="underline" href={`tel:${e.phone}`}>{e.phone}</a></>}
                  {" · "}{when(e.createdAt)}
                </p>
              </div>
              {e.service && <Badge variant="outline">{e.service}</Badge>}
            </div>
            <p className="whitespace-pre-wrap break-words text-sm">{e.message}</p>
            <Button size="sm" variant="outline" onClick={() => setHandled(e)}>
              {e.handledAt ? "Move back to open" : "Mark as answered"}
            </Button>
          </CardContent>
        </Card>
      ))}
      {result && result.meta.totalPages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-sm text-muted-foreground">Page {page} of {result.meta.totalPages}</span>
          <Button variant="outline" size="sm" disabled={page >= result.meta.totalPages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </div>
  );
}

const CommunicationHub = () => {
  const [open, setOpen] = useState(0);
  const count = useCallback(() => {
    dashboardService.getCounts().then((c) => setOpen(c.enquiries)).catch(() => undefined);
  }, []);
  useEffect(count, [count]);

  return (
  <div className="space-y-4 p-6 lg:p-8">
    <div>
      <h1 className="font-serif text-2xl font-bold lg:text-3xl">Messages</h1>
      <p className="mt-1 text-muted-foreground">Talk to clients, and answer people who wrote through the contact page.</p>
    </div>
    <Tabs defaultValue="clients">
      <TabsList>
        <TabsTrigger value="clients">Clients</TabsTrigger>
        <TabsTrigger value="website">Website enquiries{open > 0 && ` (${open})`}</TabsTrigger>
      </TabsList>
      <TabsContent value="clients"><Conversations /></TabsContent>
      <TabsContent value="website"><Enquiries onChange={count} /></TabsContent>
    </Tabs>
  </div>
  );
};

export default CommunicationHub;
