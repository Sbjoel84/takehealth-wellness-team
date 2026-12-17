import { useState } from "react";
import { Choice, Empty, ErrorNote, Loaded, Pages, Rows, Text } from "@/components/ecosystem/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { errorText, post, query, whenText, words, type Meta } from "@/services/ecosystem";
import type { Item, Move } from "@/services/operations";

function MoveDialog({ item, onClose, onDone }: { item: Item | null; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [type, setType] = useState("RECEIVE");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    const quantity = Number(qty);
    if (!Number.isInteger(quantity) || quantity === 0) return setError("Enter a whole number.");
    try {
      await post(`/api/fitdesk/inventory/${item!.id}/movements`, { type, quantity, reason: reason.trim() || undefined, reference: reference.trim() || undefined, idempotencyKey: key });
      toast({ title: "Stock updated" }); setKey(crypto.randomUUID()); setQty(""); setReason(""); setError(null); onDone(); onClose();
    } catch (err) { setError(errorText(err)); }
  };
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{item?.name}</DialogTitle><DialogDescription>{item?.onHand} {item?.unit} in stock now.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <Choice label="What happened" value={type} onChange={setType} options={[["RECEIVE", "Stock received"], ["ISSUE", "Stock issued out"], ["ADJUST", "Correct the count (+ or −)"]]} />
          <Text label={type === "ADJUST" ? "Change (e.g. -2 or 3)" : "Quantity"} inputMode="numeric" value={qty} onChange={setQty} />
          <Text label={type === "ADJUST" ? "Why (required)" : "Reason (optional)"} value={reason} onChange={setReason} />
          <Text label="Reference (delivery note, request…)" value={reference} onChange={setReference} />
          {error && <ErrorNote>{error}</ErrorNote>}
          <Button className="w-full" onClick={send}>Save</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Ledger({ item, onClose }: { item: Item | null; onClose: () => void }) {
  const l = useLoad<{ data: Move[]; meta: Meta }>(item ? `/api/fitdesk/inventory/${item.id}/movements?limit=50` : null);
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{item?.name}: stock ledger</DialogTitle><DialogDescription>Entries are permanent. A mistake is fixed by a correcting entry.</DialogDescription></DialogHeader>
        <Loaded state={l}>
          {({ data }) => data.length ? (
            <Rows head={["When", "Type", "Change", "Balance", "By", "Note"]}>
              {data.map((m) => <tr key={m.id}><td>{whenText(m.at)}</td><td>{words(m.type)}</td><td className={m.quantity < 0 ? "text-red-700" : "text-emerald-700"}>{m.quantity > 0 ? "+" : ""}{m.quantity}</td><td>{m.balanceAfter}</td><td>{m.by}</td><td>{[m.reason, m.reference].filter(Boolean).join(" · ")}</td></tr>)}
            </Rows>
          ) : <Empty title="No movements yet" />}
        </Loaded>
      </DialogContent>
    </Dialog>
  );
}

export default function Inventory({ pages }: { pages: string[] }) {
  const { toast } = useToast();
  const manage = pages.includes("inventory.manage");
  const [f, setF] = useState({ search: "", low: "", page: 1 });
  const list = useLoad<{ data: Item[]; meta: Meta }>(`/api/fitdesk/inventory${query({ search: f.search, lowOnly: f.low, page: f.page, limit: 25 })}`);
  const [moving, setMoving] = useState<Item | null>(null);
  const [ledger, setLedger] = useState<Item | null>(null);
  const [n, setN] = useState({ sku: "", name: "", unit: "unit", reorderLevel: "0" });
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    try {
      await post("/api/fitdesk/inventory", { sku: n.sku.trim(), name: n.name.trim(), unit: n.unit.trim() || "unit", reorderLevel: Number(n.reorderLevel) || 0 });
      setN({ sku: "", name: "", unit: "unit", reorderLevel: "0" }); setError(null); list.reload(); toast({ title: "Item added" });
    } catch (err) { setError(errorText(err)); }
  };
  return (
    <div className="space-y-4">
      {manage && (
        <div className="grid items-end gap-3 rounded-lg border p-4 sm:grid-cols-[1fr_2fr_1fr_1fr_auto]">
          <Text label="SKU" value={n.sku} onChange={(sku) => setN({ ...n, sku })} /><Text label="Name" value={n.name} onChange={(name) => setN({ ...n, name })} />
          <Text label="Unit" value={n.unit} onChange={(unit) => setN({ ...n, unit })} /><Text label="Reorder at" inputMode="numeric" value={n.reorderLevel} onChange={(reorderLevel) => setN({ ...n, reorderLevel })} />
          <Button onClick={add} disabled={!n.sku.trim() || !n.name.trim()}>Add item</Button>
          {error && <div className="sm:col-span-5"><ErrorNote>{error}</ErrorNote></div>}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:max-w-2xl">
        <Text label="Search" value={f.search} placeholder="Name or SKU" onChange={(search) => setF({ ...f, search, page: 1 })} />
        <Choice label="Show" value={f.low} blank="All items" onChange={(low) => setF({ ...f, low, page: 1 })} options={[["true", "Low stock only"]]} />
      </div>
      <Loaded state={list}>
        {({ data, meta }) => data.length ? (
          <>
            <Rows head={["Item", "In stock", "Reorder at", "Department", ""]}>
              {data.map((i) => (
                <tr key={i.id} className={i.active ? "" : "opacity-50"}>
                  <td><div className="font-medium">{i.name}</div><div className="text-xs text-muted-foreground">{i.sku}</div></td>
                  <td>{i.onHand} {i.unit}{i.low && <Badge variant="destructive" className="ml-2">Low</Badge>}</td><td>{i.reorderLevel || "–"}</td><td>{i.department ?? "–"}</td>
                  <td className="space-x-2 whitespace-nowrap text-right">{manage && i.active && <Button size="sm" onClick={() => setMoving(i)}>Update stock</Button>}<Button size="sm" variant="outline" onClick={() => setLedger(i)}>Ledger</Button></td>
                </tr>
              ))}
            </Rows>
            <Pages meta={meta} onPage={(page) => setF({ ...f, page })} />
          </>
        ) : <Empty title="No items found" />}
      </Loaded>
      <MoveDialog key={moving?.id} item={moving} onClose={() => setMoving(null)} onDone={list.reload} />
      <Ledger item={ledger} onClose={() => setLedger(null)} />
    </div>
  );
}
