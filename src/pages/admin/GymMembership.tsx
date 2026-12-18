import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FrontDesk } from "@/components/fitdesk/FrontDesk";
import { RegisterMember } from "@/components/fitdesk/RegisterMember";
import { Check, Crown, Dumbbell, Flame, MoreHorizontal, Plus, QrCode, Search, UserPlus } from "lucide-react";
import { DataTable, PageHead, Pills, accent, panel, primary, secondary } from "@/components/fitdesk/ui";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/useAuth";
import { useStaffAccess } from "@/hooks/useStaffAccess";
import { inFitdesk } from "@/lib/fitdeskMode";
import { ClientPicker, type PickedClient } from "@/components/admin/ClientPicker";
import { Choice, Empty, ErrorNote, Loaded, Pages, Text } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { dateText, errorText, naira, query, toKobo, words, type Meta, patch, post } from "@/services/ecosystem";
import { membershipApi, newKey, staffApi, PAY_METHODS, type GymPlan, type MembershipDetail, type MembershipRow } from "@/services/fitdesk";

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

const PLAN_COLOURS = ["#6366F1", "#16A34A", "#3B82F6", "#EC4899", "#F59E0B", "#14B8A6"];

/** The plans on sale, as cards, with how many members are on each. */
function Plans() {
  const { toast } = useToast();
  const plans = useLoad<GymPlan[]>("/api/fitdesk/plans?all=true");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", price: "", days: "28", description: "", features: "" });
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    const priceKobo = toKobo(form.price);
    const durationDays = Number(form.days);
    if (!form.name.trim() || priceKobo === null || !Number.isInteger(durationDays) || durationDays < 1) return setError("Give a name, a price and a number of days.");
    try {
      await post("/api/fitdesk/plans", { name: form.name.trim(), priceKobo, durationDays, description: form.description.trim() || undefined, features: form.features.split(",").map((x) => x.trim()).filter(Boolean) });
      setForm({ name: "", price: "", days: "28", description: "", features: "" }); setError(null); setAdding(false); plans.reload();
      toast({ title: "Plan added" });
    } catch (err) { setError(errorText(err)); }
  };
  const toggle = async (p: GymPlan) => {
    try { await patch(`/api/fitdesk/plans/${p.id}`, { active: !p.active }); plans.reload(); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <PageHead title="Membership Plans & Subscriptions" subtitle="Configurable cycle durations, pricing, privileges, and live member counts">
        {!inFitdesk("/admin/gym") && <Link to="/admin/gym" className={secondary}>Client directory</Link>}
        <button className={primary} onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add Plan</button>
      </PageHead>
      <Loaded state={plans}>
        {(list) => list.length ? (
          <div className="grid gap-4 md:grid-cols-2">
            {list.map((p, i) => (
              <div key={p.id} className={`${panel} flex flex-col justify-between p-6`}>
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-12 w-12 items-center justify-center rounded-2xl text-white" style={{ backgroundColor: PLAN_COLOURS[i % PLAN_COLOURS.length] }}><Crown className="h-6 w-6" /></span>
                      <div>
                        <h3 className="text-lg font-black">{p.name}</h3>
                        <p className="text-xs font-semibold text-muted-foreground">{p.durationDays} Days Cycle{p.enrolled != null && ` • ${p.enrolled} enrolled ${p.enrolled === 1 ? "member" : "members"}`}</p>
                      </div>
                    </div>
                    <span className="text-xl font-black">{naira(p.priceKobo)}</span>
                  </div>
                  {p.description && <p className="mt-4 text-xs font-medium leading-relaxed">{p.description}</p>}
                  {!!p.features?.length && (
                    <ul className="mt-4 space-y-2 border-t border-border pt-4">
                      {p.features.map((f) => <li key={f} className="flex items-center gap-2 text-xs"><Check className={`h-3.5 w-3.5 ${accent}`} />{f}</li>)}
                    </ul>
                  )}
                </div>
                <div className="mt-6 flex items-center justify-between border-t border-border pt-4">
                  <span className={`flex items-center gap-1.5 text-xs font-bold ${p.active ? accent : "text-muted-foreground"}`}>
                    <span className={`h-2 w-2 rounded-full ${p.active ? "bg-[#8CE024]" : "bg-muted-foreground"}`} />{p.active ? "Active in Reception Kiosk" : "Retired"}
                  </span>
                  <button className="text-[11px] font-bold text-muted-foreground hover:text-foreground" onClick={() => toggle(p)}>{p.active ? "Retire plan" : "Put on sale"}</button>
                </div>
              </div>
            ))}
          </div>
        ) : <Empty title="No membership plans configured yet">Click "Add Plan" above.</Empty>}
      </Loaded>
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add New Membership Plan</DialogTitle><DialogDescription>Members who already paid keep what they paid for.</DialogDescription></DialogHeader>
          <div className="space-y-4">
            <Text label="Plan name" value={form.name} onChange={(name) => setForm({ ...form, name })} />
            <div className="grid grid-cols-2 gap-3">
              <Text label="Price (₦)" value={form.price} onChange={(price) => setForm({ ...form, price })} inputMode="decimal" />
              <Text label="Days" value={form.days} onChange={(days) => setForm({ ...form, days })} inputMode="numeric" />
            </div>
            <Text label="Description" long value={form.description} onChange={(description) => setForm({ ...form, description })} />
            <Text label="Features (separate with commas)" value={form.features} onChange={(features) => setForm({ ...form, features })} />
            {error && <ErrorNote>{error}</ErrorNote>}
            <Button className="w-full" onClick={create}>Create plan</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type Show = "ALL" | "ACTIVE" | "EXPIRING" | "INSIDE" | "PENDING" | "EXPIRED" | "FROZEN";

/** The member directory: who they are, what they paid for, and whether they are in the gym now. */
function Directory() {
  const { toast } = useToast();
  const { isAdmin } = useAuth();
  const { pages } = useStaffAccess();
  const has = (page: string) => isAdmin || pages.includes(page);
  const [params] = useSearchParams();
  const fromLink = () => ({ show: (params.get("status") ?? "ALL") as Show, search: params.get("search") ?? "", page: 1 });
  const [filter, setFilter] = useState(fromLink);
  useEffect(() => setFilter(fromLink()), [params]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useLoad<{ data: MembershipRow[]; meta: Meta; inGym?: number }>(`/api/fitdesk/memberships${query({
    search: filter.search, page: filter.page, limit: 20,
    only: filter.show === "EXPIRING" ? "expiring" : filter.show === "INSIDE" ? "inside" : "",
    status: ["ALL", "EXPIRING", "INSIDE"].includes(filter.show) ? "" : filter.show,
  })}`);
  const plans = useLoad<GymPlan[]>("/api/fitdesk/plans?all=true");
  const [registering, setRegistering] = useState(false);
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
  const act = async (fn: () => Promise<unknown>, done: string) => {
    try { await fn(); toast({ title: done }); list.reload(); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  const punch = (m: MembershipRow) => act(() => post("/api/fitdesk/attendance/punch", { patientId: m.patientId }), `${m.name} ${m.inside ? "checked out" : "checked in"}`);
  const inGym = list.data?.inGym;

  return (
    <div className="space-y-6 p-6 lg:p-8">
      <PageHead title="Clients & Member Directory" subtitle="Complete member records, subscription cycles, workout streaks, and QR pass management">
        {!inFitdesk("/admin/gym") && <Link to="/admin/gym?tab=plans" className={secondary}>Membership plans</Link>}
        {has("attendance.kiosk") && <Link to="/fitdesk/station" className={secondary}><QrCode className={`h-4 w-4 ${accent}`} />Scan Station</Link>}
        {has("membership.manage") && <button className={secondary} onClick={() => setSelling(null)}><Dumbbell className={`h-4 w-4 ${accent}`} />Sell or renew</button>}
        {has("members.manage") && <button className={primary} onClick={() => setRegistering(true)}><UserPlus className="h-4 w-4" />Register Member</button>}
      </PageHead>

      {has("members.manage") && <FrontDesk />}

      <div className={`${panel} flex flex-col items-center justify-between gap-3 p-3 sm:flex-row`}>
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <input aria-label="Search by name, ID or phone" placeholder="Search by name, ID, phone..." value={filter.search}
            onChange={(e) => setFilter({ ...filter, search: e.target.value, page: 1 })}
            className="w-full rounded-xl border border-border bg-muted py-1.5 pl-9 pr-3 text-xs font-semibold outline-none focus:border-[#15803D]" />
        </div>
        <Pills<Show> value={filter.show} onChange={(show) => setFilter({ ...filter, show, page: 1 })} options={[
          ["ALL", "All"], ["ACTIVE", "Active"], ["EXPIRING", "Expiring Soon"], ["INSIDE", inGym == null ? "Currently in Gym" : `Currently in Gym (${inGym})`],
          ["PENDING", "Awaiting payment"], ["EXPIRED", "Expired"], ["FROZEN", "Frozen"],
        ]} />
      </div>

      <Loaded state={list}>
        {({ data, meta }) => (
          <>
            <DataTable head={["Member", "Plan & Cycle", "Streak & Attendance", "Assigned Trainer", "Renewal Due", "Floor Status", "Actions"]} empty={!data.length && "No members found."}>
              {data.map((m) => (
                <tr key={m.id}>
                  <td>
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#15803D] text-xs font-bold text-white">{m.name.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase()}</span>
                      <div>
                        <Link to={`/admin/gym/members/${m.patientId}`} className="font-extrabold hover:underline">{m.name}</Link>
                        <p className="font-mono text-[11px] text-muted-foreground">{m.memberNumber ?? "No member number"}</p>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className="font-bold">{m.plan ?? "No plan"}</span>
                    {m.cycleDays != null && <p className="text-[11px] text-muted-foreground">{m.cycleDays} Days Cycle</p>}
                    {m.unpaidKobo > 0 && <p className="text-[11px] font-bold text-amber-600">Owes {naira(m.unpaidKobo)}</p>}
                  </td>
                  <td>
                    <div className="flex items-center gap-3">
                      <span className="flex items-center gap-1 font-bold text-orange-500" title="Days in a row"><Flame className="h-3.5 w-3.5" />{m.streakDays ?? 0}d</span>
                      <span className={`rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold ${accent}`} title="Days visited this month so far">{m.monthRatePercent ?? 0}%</span>
                    </div>
                  </td>
                  <td className="font-semibold">{m.trainer ?? "Self-Guided"}</td>
                  <td>
                    <span className={`font-bold ${m.status === "ACTIVE" && m.remainingDays <= 3 ? "text-rose-500" : ""}`}>{m.expiresAt ? dateText(m.expiresAt) : "–"}</span>
                    <p className="text-[10px] text-muted-foreground">{m.status === "ACTIVE" ? `${m.remainingDays} days remaining` : words(m.status)}</p>
                  </td>
                  <td>
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${m.inside ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}>
                      <span className={`h-2 w-2 rounded-full ${m.inside ? "bg-[#8CE024]" : "bg-muted-foreground"}`} />{m.inside ? "In Gym" : "Away"}
                    </span>
                  </td>
                  <td>
                    <div className="flex items-center justify-end gap-2">
                      {(has("attendance.kiosk") || has("attendance.manage")) && (
                        <button onClick={() => punch(m)} className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${m.inside ? "bg-rose-500/10 text-rose-600 dark:text-rose-300" : `bg-emerald-500/10 ${accent}`}`}>{m.inside ? "Check Out" : "Check In"}</button>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger aria-label={`More actions for ${m.name}`} className="rounded-lg p-1 text-muted-foreground hover:bg-muted"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem asChild><Link to={`/admin/gym/members/${m.patientId}`}>Open record</Link></DropdownMenuItem>
                          {has("members.manage") && <DropdownMenuItem onClick={() => issue(m, !!m.memberNumber)}>{m.memberNumber ? "Reset PIN" : "Issue number & PIN"}</DropdownMenuItem>}
                          {has("membership.manage") && m.unpaidKobo > 0 && <DropdownMenuItem onClick={() => setPaying(m)}>Record payment</DropdownMenuItem>}
                          {has("membership.manage") && m.status === "ACTIVE" && <DropdownMenuItem onClick={() => act(() => membershipApi.freeze(m.patientId), "Membership frozen")}>Freeze</DropdownMenuItem>}
                          {has("membership.manage") && m.status === "FROZEN" && <DropdownMenuItem onClick={() => act(() => membershipApi.reactivate(m.patientId), "Membership reactivated")}>Reactivate</DropdownMenuItem>}
                          {has("membership.manage") && m.unpaidKobo === 0 && m.status !== "FROZEN" && m.status !== "CANCELLED" && <DropdownMenuItem onClick={() => setSelling({ id: m.patientId, name: m.name })}>Renew</DropdownMenuItem>}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </td>
                </tr>
              ))}
            </DataTable>
            <Pages meta={meta} onPage={(page) => setFilter({ ...filter, page })} />
          </>
        )}
      </Loaded>

      <RegisterMember open={registering} onClose={() => setRegistering(false)} onRegistered={(m) => { list.reload(); if (has("membership.manage")) setSelling(m); }} />
      <SellDialog open={selling !== undefined} onClose={() => setSelling(undefined)} plans={plans.data ?? []} preset={selling ?? null} onDone={list.reload} />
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
      <PayDialog row={paying} onClose={() => setPaying(null)} onDone={list.reload} />
    </div>
  );
}

/** Clients and Memberships are separate entries in the FitDesk menu, sharing this address. */
const GymMembership = () => {
  const [params] = useSearchParams();
  return params.get("tab") === "plans" ? <Plans /> : <Directory />;
};

export default GymMembership;
