import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { RegisterMember } from "@/components/fitdesk/RegisterMember";
import { Dumbbell } from "lucide-react";
import { ClientPicker, type PickedClient } from "@/components/admin/ClientPicker";
import { Empty, ErrorNote, Loaded, Pages, Rows, Choice, Text, Title } from "@/components/ecosystem/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { dateText, errorText, naira, query, toKobo, words, type Meta, patch, post } from "@/services/ecosystem";
import { membershipApi, newKey, staffApi, PAY_METHODS, type GymPlan, type MembershipDetail, type MembershipRow } from "@/services/fitdesk";

const STATE_STYLE: Record<string, string> = {
  ACTIVE: "bg-emerald-100 text-emerald-800", EXPIRED: "bg-red-100 text-red-800", FROZEN: "bg-sky-100 text-sky-800",
  PENDING: "bg-amber-100 text-amber-800", CANCELLED: "bg-slate-200 text-slate-700",
};
const StateBadge = ({ value }: { value: string }) => <Badge variant="secondary" className={STATE_STYLE[value]}>{words(value)}</Badge>;

/** Sell or renew a membership for one member, optionally taking a first payment. */
function SellDialog({ open, onClose, plans, preset, onDone }: {
  open: boolean; onClose: () => void; plans: GymPlan[]; preset: PickedClient | null; onDone: () => void;
}) {
  const { toast } = useToast();
  const [picked, setPicked] = useState<PickedClient | null>(null);
  const member = preset ?? picked;
  const [planId, setPlanId] = useState("");
  const [percent, setPercent] = useState("");
  const [paid, setPaid] = useState("");
  const [method, setMethod] = useState("CASH");
  const [reference, setReference] = useState("");
  const [key, setKey] = useState(newKey);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const plan = plans.find((p) => p.id === planId);
  const bps = percent.trim() ? Math.round(Number(percent) * 100) : 0;
  const discount = plan ? Math.floor((plan.priceKobo * bps) / 10_000) : 0;
  const due = plan ? plan.priceKobo - discount : 0;

  const submit = async () => {
    const paidKobo = paid.trim() ? toKobo(paid) : 0;
    if (!member || !plan) return setError("Choose a member and a plan.");
    if (paidKobo === null || bps < 0 || bps > 10_000) return setError("Check the amount paid and the discount.");
    setBusy(true);
    setError(null);
    try {
      await membershipApi.sell(member.id, {
        planId, amountPaidKobo: paidKobo, idempotencyKey: key,
        ...(bps && { discount: { percentBps: bps } }),
        ...(paidKobo > 0 && { method, reference: reference.trim() || undefined }),
      });
      toast({ title: "Membership saved", description: `${member.name}: ${plan.name}` });
      setKey(newKey()); setPaid(""); setPercent(""); setPlanId(""); setPicked(null);
      onDone(); onClose();
    } catch (err) {
      setError(errorText(err)); // the same key is kept, so pressing again cannot charge twice
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Sell or renew a membership</DialogTitle>
          <DialogDescription>A renewal continues from the current expiry date, so no paid days are lost.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {preset ? <p className="font-medium">{preset.name}</p> : <ClientPicker value={picked} onChange={setPicked} />}
          <Choice label="Plan" value={planId} blank="Choose a plan" onChange={setPlanId}
            options={plans.filter((p) => p.active).map((p) => [p.id, `${p.name}: ${naira(p.priceKobo)} for ${p.durationDays} days`])} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Text label="Discount (%)" value={percent} onChange={setPercent} inputMode="decimal" placeholder="0" />
            <Text label="Amount paid now (₦)" value={paid} onChange={setPaid} inputMode="decimal" placeholder={plan ? String(due / 100) : "0"} />
          </div>
          {Number(paid) > 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Choice label="Paid by" value={method} onChange={setMethod} options={PAY_METHODS} />
              <Text label="Reference (optional)" value={reference} onChange={setReference} />
            </div>
          )}
          {plan && <p className="text-sm text-muted-foreground">To pay: <strong>{naira(due)}</strong>{discount > 0 && ` (after ${naira(discount)} off)`}. The membership starts once it is fully paid.</p>}
          {error && <ErrorNote>{error}</ErrorNote>}
          <Button className="w-full" onClick={submit} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PayDialog({ row, onClose, onDone }: { row: MembershipRow | null; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("CASH");
  const [key, setKey] = useState(newKey);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const kobo = toKobo(amount);
    if (!row || !kobo) return setError("Enter the amount received.");
    setBusy(true); setError(null);
    try {
      const detail: MembershipDetail = await membershipApi.detail(row.patientId);
      const cycle = detail.cycles.find((c) => c.status === "AWAITING_PAYMENT");
      if (!cycle) throw new Error("Nothing is waiting for payment.");
      await membershipApi.pay(cycle.id, { amountKobo: kobo, method, idempotencyKey: key });
      toast({ title: "Payment recorded" });
      setKey(newKey()); setAmount(""); onDone(); onClose();
    } catch (err) {
      setError(err instanceof Error && !("status" in err) ? err.message : errorText(err));
    } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record a payment</DialogTitle>
          <DialogDescription>{row?.name} still owes {naira(row?.unpaidKobo)}.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Text label="Amount received (₦)" value={amount} onChange={setAmount} inputMode="decimal" />
          <Choice label="Paid by" value={method} onChange={setMethod} options={PAY_METHODS} />
          {error && <ErrorNote>{error}</ErrorNote>}
          <Button className="w-full" onClick={submit} disabled={busy}>{busy ? "Saving…" : "Record payment"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Plans({ plans }: { plans: ReturnType<typeof useLoad<GymPlan[]>> }) {
  const { toast } = useToast();
  const [form, setForm] = useState({ name: "", price: "", days: "30", features: "" });
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    const priceKobo = toKobo(form.price);
    const durationDays = Number(form.days);
    if (!form.name.trim() || priceKobo === null || !Number.isInteger(durationDays) || durationDays < 1) return setError("Give a name, a price and a number of days.");
    try {
      await post("/api/fitdesk/plans", { name: form.name.trim(), priceKobo, durationDays, features: form.features.split(",").map((x) => x.trim()).filter(Boolean) });
      setForm({ name: "", price: "", days: "30", features: "" }); setError(null); plans.reload();
      toast({ title: "Plan added" });
    } catch (err) { setError(errorText(err)); }
  };
  const toggle = async (p: GymPlan) => {
    try { await patch(`/api/fitdesk/plans/${p.id}`, { active: !p.active }); plans.reload(); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  return (
    <div className="space-y-6">
      <div className="grid items-end gap-4 rounded-lg border p-4 sm:grid-cols-[2fr_1fr_1fr_auto]">
        <Text label="Plan name" value={form.name} onChange={(name) => setForm({ ...form, name })} />
        <Text label="Price (₦)" value={form.price} onChange={(price) => setForm({ ...form, price })} inputMode="decimal" />
        <Text label="Days" value={form.days} onChange={(days) => setForm({ ...form, days })} inputMode="numeric" />
        <Button onClick={create}>Add plan</Button>
        <div className="sm:col-span-4"><Text label="Features (separate with commas)" value={form.features} onChange={(features) => setForm({ ...form, features })} /></div>
        {error && <div className="sm:col-span-4"><ErrorNote>{error}</ErrorNote></div>}
      </div>
      <Loaded state={plans}>
        {(list) => list.length ? (
          <Rows head={["Plan", "Price", "Length", "Status", ""]}>
            {list.map((p) => (
              <tr key={p.id}>
                <td><div className="font-medium">{p.name}</div>{!!p.features?.length && <div className="text-xs text-muted-foreground">{p.features.join(" · ")}</div>}</td><td>{naira(p.priceKobo)}</td><td>{p.durationDays} days</td>
                <td>{p.active ? "On sale" : "Retired"}</td>
                <td className="text-right"><Button size="sm" variant="outline" onClick={() => toggle(p)}>{p.active ? "Retire" : "Put on sale"}</Button></td>
              </tr>
            ))}
          </Rows>
        ) : <Empty title="No plans yet">Add the first plan above.</Empty>}
      </Loaded>
    </div>
  );
}

const GymMembership = () => {
  const { toast } = useToast();
  const [params] = useSearchParams();
  const [filter, setFilter] = useState({ status: params.get("status") ?? "", search: params.get("search") ?? "", page: 1 });
  const [registering, setRegistering] = useState(false);
  useEffect(() => { setFilter((x) => ({ ...x, status: params.get("status") ?? "", search: params.get("search") ?? "", page: 1 })); }, [params]);
  const list = useLoad<{ data: MembershipRow[]; meta: Meta }>(`/api/fitdesk/memberships${query({ ...filter, limit: 20 })}`);
  const plans = useLoad<GymPlan[]>("/api/fitdesk/plans?all=true");
  const expiring = useLoad<{ patientId: string }[]>("/api/fitdesk/memberships/expiring?days=7");
  const [selling, setSelling] = useState<PickedClient | null | undefined>(undefined);
  const [paying, setPaying] = useState<MembershipRow | null>(null);
  const [issued, setIssued] = useState<{ name: string; memberNumber: string; pin?: string } | null>(null);
  const issue = async (m: MembershipRow, resetPin: boolean) => {
    try {
      const out = await staffApi.memberCredentials(m.patientId, resetPin);
      setIssued({ name: m.name, ...out });
      list.reload();
    } catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  const reloadAll = () => { list.reload(); expiring.reload(); };

  const act = async (fn: () => Promise<unknown>, done: string) => {
    try { await fn(); toast({ title: done }); reloadAll(); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };

  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Title title="Gym memberships" subtitle={`${expiring.data?.length ?? 0} ending in the next 7 days`}
        action={<div className="flex gap-2"><Button variant="outline" onClick={() => setRegistering(true)}>Register member</Button><Button onClick={() => setSelling(null)}><Dumbbell className="mr-2 h-4 w-4" />Sell or renew</Button></div>} />
      <RegisterMember open={registering} onClose={() => setRegistering(false)} onRegistered={(m) => setSelling(m)} />
      <Tabs key={params.get("tab")} defaultValue={params.get("tab") ?? "members"}>
        <TabsList><TabsTrigger value="members">Memberships</TabsTrigger><TabsTrigger value="plans">Plans</TabsTrigger></TabsList>
        <TabsContent value="members" className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:max-w-2xl">
            <Text label="Search" value={filter.search} placeholder="Name, member number or phone" onChange={(search) => setFilter({ ...filter, search, page: 1 })} />
            <Choice label="Status" value={filter.status} blank="All" onChange={(status) => setFilter({ ...filter, status, page: 1 })}
              options={["ACTIVE", "EXPIRED", "FROZEN", "PENDING"].map((s) => [s, words(s)] as [string, string])} />
          </div>
          <Loaded state={list}>
            {({ data, meta }) => data.length ? (
              <>
                <Rows head={["Member", "Plan", "Status", "Expires", "Days left", ""]}>
                  {data.map((m) => (
                    <tr key={m.id}>
                      <td><Link to={`/admin/gym/members/${m.patientId}`} className="font-medium underline-offset-2 hover:underline">{m.name}</Link><div className="text-xs text-muted-foreground">{m.memberNumber ?? "No member number"}</div></td>
                      <td>{m.plan ?? "–"}{m.unpaidKobo > 0 && <div className="text-xs text-amber-700">Owes {naira(m.unpaidKobo)}</div>}</td>
                      <td><StateBadge value={m.status} /></td>
                      <td>{m.expiresAt ? dateText(m.expiresAt) : "–"}</td>
                      <td>{m.remainingDays}</td>
                      <td className="space-x-2 whitespace-nowrap text-right">
                        <Button size="sm" variant="ghost" onClick={() => issue(m, !!m.memberNumber)}>{m.memberNumber ? "Reset PIN" : "Issue number & PIN"}</Button>
                        {m.unpaidKobo > 0 && <Button size="sm" onClick={() => setPaying(m)}>Record payment</Button>}
                        {m.status === "ACTIVE" && <Button size="sm" variant="outline" onClick={() => act(() => membershipApi.freeze(m.patientId), "Membership frozen")}>Freeze</Button>}
                        {m.status === "FROZEN" && <Button size="sm" variant="outline" onClick={() => act(() => membershipApi.reactivate(m.patientId), "Membership reactivated")}>Reactivate</Button>}
                        {m.unpaidKobo === 0 && m.status !== "FROZEN" && m.status !== "CANCELLED" && (
                          <Button size="sm" variant="outline" onClick={() => setSelling({ id: m.patientId, name: m.name })}>Renew</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </Rows>
                <Pages meta={meta} onPage={(page) => setFilter({ ...filter, page })} />
              </>
            ) : <Empty title="No memberships found">Sell the first one with the button above.</Empty>}
          </Loaded>
        </TabsContent>
        <TabsContent value="plans"><Plans plans={plans} /></TabsContent>
      </Tabs>
      <SellDialog open={selling !== undefined} onClose={() => setSelling(undefined)} plans={plans.data ?? []} preset={selling ?? null} onDone={reloadAll} />
      <Dialog open={!!issued} onOpenChange={(o) => !o && setIssued(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{issued?.name}</DialogTitle>
            <DialogDescription>{issued?.pin ? "Give the member this PIN now. It is shown once and cannot be looked up later." : "The member number is ready. The PIN was issued earlier."}</DialogDescription>
          </DialogHeader>
          <div className="rounded-lg bg-muted p-4 text-center">
            <div className="text-xs text-muted-foreground">Member number {issued?.memberNumber}</div>
            {issued?.pin && <div className="mt-1 text-3xl font-semibold tracking-[0.3em]">{issued.pin}</div>}
          </div>
          <Button onClick={() => setIssued(null)}>Done</Button>
        </DialogContent>
      </Dialog>
      <PayDialog row={paying} onClose={() => setPaying(null)} onDone={reloadAll} />
    </div>
  );
};

export default GymMembership;
