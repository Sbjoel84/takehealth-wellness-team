import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, Trash2 } from "lucide-react";
import { Choice, Empty, Facts, Loaded, Note, Pages, Rows, Status, Text, Tick, Title } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAsk } from "@/hooks/useAsk";
import { useAuth } from "@/hooks/useAuth";
import { useAction, useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { openFile } from "@/lib/files";
import {
  CYCLES,
  dateText,
  dayKey,
  naira,
  patch,
  post,
  put,
  query,
  toKobo,
  whenText,
  words,
  type Cycle,
  type DirectoryMeta,
  type Entitlement,
  type Meta,
  type Plan,
  type Settlement,
} from "@/services/ecosystem";

/** Dates are typed as days in Nigeria. */
const dayStart = (d: string) => (d ? `${d}T00:00:00+01:00` : null);
const dayEnd = (d: string) => (d ? `${d}T23:59:59+01:00` : null);
/** 12.5 typed as a percentage, as the basis points the server stores. */
const toBps = (v: string) => Math.round(Number(v.replace("%", "")) * 100);

const Money = () => {
  const { user } = useAuth();
  const canChange = user?.role === "ADMIN";
  const [params, setParams] = useSearchParams();
  const tabs: [string, string, ReactNode][] = [
    ["payments", "Payments", <Payments canChange={canChange} />],
    ["settlements", "Settlements", <SettlementsTab canChange={canChange} />],
    ["reconciliation", "Reconciliation", <Reconciliation />],
    ["commission", "Commission", <Commission canChange={canChange} />],
    ["plans", "Plans and discounts", <Plans canChange={canChange} />],
    ["subscriptions", "Subscriptions", <Subscriptions canChange={canChange} />],
  ];
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Title title="Payments and plans" subtitle="Payments, what providers are owed, commission and subscriptions." />
      {!canChange && <Note>You can look at these. Only a full administrator can change them.</Note>}
      <Tabs value={params.get("tab") ?? "payments"} onValueChange={(tab) => setParams({ tab }, { replace: true })}>
        <TabsList className="h-auto flex-wrap justify-start">
          {tabs.map(([key, label]) => (
            <TabsTrigger key={key} value={key}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map(([key, , content]) => (
          <TabsContent key={key} value={key} className="pt-4">
            {content}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
};

/* ---------------- payments ---------------- */

interface Tx {
  id: string;
  reference: string;
  purpose: string;
  method: string;
  description: string;
  amountKobo: number;
  commissionKobo: number;
  payableKobo: number;
  refundedKobo: number;
  status: string;
  gateway: string | null;
  gatewayId: string | null;
  proofSentAt: string | null;
  failureReason: string | null;
  attention: string | null;
  createdAt: string;
  paidAt: string | null;
  user: { name: string; email: string } | null;
  facility: { name: string } | null;
  partner: { name: string } | null;
  appointment: { status: string } | null;
  refunds: { id: string; kind: string; amountKobo: number; status: string }[];
}

const Payments = ({ canChange }: { canChange: boolean }) => {
  // Opens on what is waiting for someone, such as transfers to check.
  const [filter, setFilter] = useState({ search: "", status: "", method: "", from: "", to: "", attention: true, page: 1 });
  const set = (changes: Partial<typeof filter>) => setFilter({ ...filter, page: 1, ...changes });
  const list = useLoad<{ data: Tx[]; meta: Meta }>(`/api/admin/money/transactions${query(filter)}`);
  const { ask, dialog } = useAsk();
  const { busy, run } = useAction();
  const act = async (t: Tx, action: string, body: object = {}) => {
    await post(`/api/admin/money/transactions/${t.id}/${action}`, body);
    await list.reload();
  };
  const buttons = (t: Tx): [string, () => void][] => {
    const refundable = canChange && t.method === "PLATFORM" && ["SUCCESS", "PARTIALLY_REFUNDED"].includes(t.status);
    const transfer = t.gateway === "transfer";
    const unsettled = transfer && ["PENDING", "FAILED", "MISMATCH"].includes(t.status);
    return [
      ...(transfer && t.proofSentAt ? [["See receipt", () => run(() => openFile(`/api/admin/money/transactions/${t.id}/receipt`))] as [string, () => void]] : []),
      ...(canChange && unsettled
        ? ([
            [
              "Money received",
              () =>
                ask({
                  title: `Confirm ${t.reference}`,
                  description: `Check TakeHealth's bank account first. A receipt can be faked. We expect ${naira(t.amountKobo)} from ${t.user?.name ?? "the client"}.${t.proofSentAt ? "" : " They haven't sent a receipt."}`,
                  fields: [
                    { key: "amount", label: "Total received", type: "money", hint: "If it isn't the full price, the payment is marked as the wrong amount." },
                    { key: "bankReference", label: "Bank's reference", hint: "From the bank statement or alert. Each one can be used once." },
                  ],
                  confirm: "Confirm payment",
                  done: "Saved",
                  action: (v) => act(t, "received", { amountKobo: toKobo(v.amount), bankReference: v.bankReference }),
                }),
            ],
          ] as [string, () => void][])
        : []),
      ...(canChange && transfer && t.status === "PENDING"
        ? ([
            [
              "Not received",
              () =>
                ask({
                  title: `Decline ${t.reference}`,
                  description: "The client is told why, and can send another receipt.",
                  fields: [{ key: "reason", label: "What should the client know?", type: "long" }],
                  confirm: "Decline payment",
                  danger: true,
                  done: "The client has been told",
                  action: (v) => act(t, "decline", v),
                }),
            ],
          ] as [string, () => void][])
        : []),
      ...(t.method === "PLATFORM" && !transfer && ["PENDING", "FAILED"].includes(t.status) ? [["Check with provider", () => run(() => act(t, "verify"), "Checked")] as [string, () => void]] : []),
      ...(refundable
        ? ([
            [
              "Refund",
              () =>
                ask({
                  title: `Refund ${t.reference}`,
                  description: `${t.user?.name ?? "The client"} paid ${naira(t.amountKobo)}. ${naira(t.amountKobo - t.refundedKobo)} can still be refunded. ${transfer ? "Send it from TakeHealth's bank first, then record it here." : "This sends real money."}`,
                  fields: [
                    { key: "amount", label: "Amount", type: "money", value: String((t.amountKobo - t.refundedKobo) / 100) },
                    { key: "reason", label: "Reason", type: "long" },
                    ...(transfer ? [{ key: "bankReference", label: "Bank's reference for the money sent back" }] : []),
                  ],
                  confirm: transfer ? "Record refund" : "Refund",
                  danger: true,
                  done: transfer ? "Refund recorded" : "Refund sent to the payment provider",
                  action: (v) => act(t, "refund", { amountKobo: toKobo(v.amount), reason: v.reason, ...(transfer ? { bankReference: v.bankReference } : {}) }),
                }),
            ],
            [
              "Record reversal",
              () =>
                ask({
                  title: `Record that the bank took back ${t.reference}`,
                  description: "Use this only when the payment provider shows the money has already gone back, such as after a chargeback. It sends nothing.",
                  fields: [{ key: "reason", label: "What happened", type: "long" }],
                  confirm: "Record reversal",
                  danger: true,
                  done: "Reversal recorded",
                  action: (v) => act(t, "reverse", v),
                }),
            ],
          ] as [string, () => void][])
        : []),
      ...(canChange && t.attention
        ? [
            [
              "Dealt with",
              () =>
                ask({
                  title: "Mark as dealt with",
                  description: t.attention,
                  fields: [{ key: "note", label: "What you did", type: "long" }],
                  confirm: "Save",
                  done: "Saved",
                  action: (v) => act(t, "resolve", v),
                }),
            ] as [string, () => void],
          ]
        : []),
    ];
  };
  return (
    <div className="space-y-4">
      <div className="grid items-end gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <Text label="Reference, email or facility" value={filter.search} onChange={(search) => set({ search })} />
        <Choice
          label="Status"
          value={filter.status}
          blank="All"
          options={["PENDING", "SUCCESS", "FAILED", "MISMATCH", "PARTIALLY_REFUNDED", "REFUNDED", "REVERSED"].map((s) => [s, s === "SUCCESS" ? "Paid" : s === "MISMATCH" ? "Wrong amount" : words(s)])}
          onChange={(status) => set({ status })}
        />
        <Choice
          label="Paid"
          value={filter.method}
          blank="Any way"
          options={[
            ["PLATFORM", "Through TakeHealth"],
            ["DIRECT", "To the facility"],
            ["FREE", "Nothing to pay"],
          ]}
          onChange={(method) => set({ method })}
        />
        <Text label="From" type="date" value={filter.from} onChange={(from) => set({ from })} />
        <Text label="To" type="date" value={filter.to} onChange={(to) => set({ to })} />
      </div>
      <Tick label="Only payments a person needs to look at" checked={filter.attention} onChange={(attention) => set({ attention })} />
      <Loaded state={list}>
        {({ data, meta }) =>
          data.length ? (
            <>
              <Rows head={["Payment", "Client", "To", "Amount", "Status", ""]}>
                {data.map((t) => (
                  <tr key={t.id}>
                    <td>
                      {t.description}
                      <span className="block text-muted-foreground">
                        {t.reference}, {whenText(t.paidAt ?? t.createdAt)}
                      </span>
                      {t.gateway === "transfer" && (
                        <span className="block text-muted-foreground">
                          Bank transfer
                          {t.gatewayId ? `, bank reference ${t.gatewayId}` : t.proofSentAt ? `, receipt sent ${whenText(t.proofSentAt)}` : ""}
                          {t.status === "FAILED" && t.failureReason ? `. You told them: ${t.failureReason}` : ""}
                        </span>
                      )}
                      {(t.attention || t.appointment?.status === "CANCELLED") && t.method === "PLATFORM" && (
                        <span className="block text-destructive">{t.attention ?? "The visit was cancelled."}</span>
                      )}
                    </td>
                    <td>
                      {t.user?.name}
                      <span className="block text-muted-foreground">{t.user?.email}</span>
                    </td>
                    <td>{t.facility?.name ?? t.partner?.name ?? "TakeHealth"}</td>
                    <td className="whitespace-nowrap">
                      {naira(t.amountKobo)}
                      {t.method === "PLATFORM" && t.purpose !== "SUBSCRIPTION" && (
                        <span className="block text-muted-foreground">
                          {naira(t.commissionKobo)} commission
                          <br />
                          {naira(t.payableKobo)} to provider
                        </span>
                      )}
                    </td>
                    <td>
                      <Status value={t.status} />
                      {t.refunds.map((r) => (
                        <span key={r.id} className="block text-muted-foreground">
                          {words(r.kind)} {naira(r.amountKobo)}: {words(r.status).toLowerCase()}
                        </span>
                      ))}
                    </td>
                    <td>
                      <div className="flex flex-wrap justify-end gap-1">
                        {buttons(t).map(([label, onClick]) => (
                          <Button key={label} size="sm" variant="outline" disabled={busy} onClick={onClick}>
                            {label}
                          </Button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </Rows>
              <Pages meta={meta} onPage={(page) => setFilter({ ...filter, page })} />
            </>
          ) : (
            <Empty title="No payments here" />
          )
        }
      </Loaded>
      {dialog}
    </div>
  );
};

/* ---------------- settlements ---------------- */

interface Owed {
  facilityId: string | null;
  partnerId: string | null;
  name: string;
  hasBankDetails: boolean;
  amountKobo: number;
}
type AdminSettlement = Settlement & {
  id: string;
  payee: { name: string; bankName: string | null; bankAccountName: string | null; bankAccountNumber: string | null } | null;
};

const SettlementsTab = ({ canChange }: { canChange: boolean }) => {
  const [page, setPage] = useState(1);
  const data = useLoad<{ owed: Owed[]; settlements: AdminSettlement[]; meta: Meta }>(`/api/admin/money/settlements?page=${page}`);
  const { ask, dialog } = useAsk();
  const { busy, run } = useAction();
  const send = async (path: string, body: object) => {
    await post(`/api/admin/money/settlements${path}`, body);
    await data.reload();
  };
  return (
    <Loaded state={data}>
      {({ owed, settlements, meta }) => (
        <div className="space-y-6">
          <h2 className="font-serif text-xl font-semibold">Owed now</h2>
          {owed.length ? (
            <Rows head={["Provider", "Amount", ""]}>
              {owed.map((o) => (
                <tr key={o.facilityId ?? o.partnerId}>
                  <td>
                    {o.name}
                    {!o.hasBankDetails && <span className="block text-destructive">No bank account yet</span>}
                    {o.amountKobo < 0 && <span className="block text-muted-foreground">They owe TakeHealth after refunds. It comes off their next settlement.</span>}
                  </td>
                  <td className="whitespace-nowrap font-medium">{naira(o.amountKobo)}</td>
                  <td className="text-right">
                    {canChange && o.amountKobo > 0 && (
                      <Button
                        size="sm"
                        disabled={busy || !o.hasBankDetails}
                        onClick={() => run(() => send("", o.facilityId ? { facilityId: o.facilityId } : { partnerId: o.partnerId }), "Settlement prepared")}
                      >
                        Prepare settlement
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </Rows>
          ) : (
            <Empty title="Nobody is owed anything" />
          )}
          <h2 className="font-serif text-xl font-semibold">Settlements</h2>
          {settlements.length ? (
            <>
              <Rows head={["Settlement", "Pay to", "Amount", "Status", ""]}>
                {settlements.map((s) => (
                  <tr key={s.id}>
                    <td>
                      {s.reference}
                      <span className="block text-muted-foreground">{dateText(s.createdAt)}</span>
                    </td>
                    <td>
                      {s.payee?.name}
                      <span className="block text-muted-foreground">
                        {[s.payee?.bankName, s.payee?.bankAccountName, s.payee?.bankAccountNumber].filter(Boolean).join(", ")}
                      </span>
                    </td>
                    <td className="whitespace-nowrap font-medium">{naira(s.amountKobo)}</td>
                    <td>
                      <Status value={s.status} />
                      {s.bankReference && <span className="block text-muted-foreground">{s.bankReference}</span>}
                    </td>
                    <td>
                      {canChange && s.status === "PENDING" && (
                        <div className="flex justify-end gap-1">
                          <Button
                            size="sm"
                            onClick={() =>
                              ask({
                                title: `Record the transfer of ${naira(s.amountKobo)}`,
                                description: "Make the bank transfer first. This only records it.",
                                fields: [{ key: "bankReference", label: "Bank's reference" }],
                                confirm: "Mark as paid",
                                done: "Settlement marked as paid",
                                action: (v) => send(`/${s.id}`, { status: "PAID", ...v }),
                              })
                            }
                          >
                            Mark as paid
                          </Button>
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => send(`/${s.id}`, { status: "CANCELLED" }), "Settlement cancelled")}>
                            Cancel
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </Rows>
              <Pages meta={meta} onPage={setPage} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">None yet.</p>
          )}
          {dialog}
        </div>
      )}
    </Loaded>
  );
};

/* ---------------- reconciliation ---------------- */

interface Totals {
  totals: { method: string; purpose: string; count: number; amountKobo: number; commissionKobo: number; payableKobo: number; refundedKobo: number }[];
  refunds: { status: string; kind: string; count: number; amountKobo: number }[];
  settlements: { status: string; count: number; amountKobo: number }[];
  owedNowKobo: number;
  needAttention: number;
  stalePayments: { id: string; reference: string; amountKobo: number; description: string; createdAt: string }[];
  outOfBalance: { id: string; reference: string; expectedKobo: number; ledgerKobo: number }[];
}

const Reconciliation = () => {
  const [period, setPeriod] = useState({ from: `${dayKey().slice(0, 8)}01`, to: dayKey() });
  const data = useLoad<Totals>(`/api/admin/money/reconciliation${query(period)}`);
  const { toast } = useToast();
  const { busy, run } = useAction();
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <Text label="From" type="date" value={period.from} onChange={(from) => setPeriod({ ...period, from })} />
        <Text label="To" type="date" value={period.to} onChange={(to) => setPeriod({ ...period, to })} />
        <Button
          variant="outline"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await post("/api/admin/money/jobs/run");
              toast({ title: "Checks finished", description: "Pending payments, expired plans and reminders are up to date." });
              await data.reload();
            })
          }
        >
          {busy ? "Running…" : "Run checks now"}
        </Button>
      </div>
      <Loaded state={data}>
        {(d) => (
          <div className="space-y-6">
            <Facts
              rows={[
                ["Owed to providers now", naira(d.owedNowKobo)],
                ["Payments a person needs to look at", String(d.needAttention)],
              ]}
            />
            <Rows head={["Paid in this period", "Payments", "Amount", "Commission", "To providers", "Refunded"]}>
              {d.totals.map((t) => (
                <tr key={t.method + t.purpose}>
                  <td>
                    {{ APPOINTMENT: "Visits", SUBSCRIPTION: "Plans", PRODUCT_ORDER: "Product orders" }[t.purpose] ?? t.purpose},{" "}
                    {t.method === "DIRECT" ? "paid to the facility" : t.method === "FREE" ? "nothing to pay" : "through TakeHealth"}
                  </td>
                  <td>{t.count}</td>
                  <td className="whitespace-nowrap">{naira(t.amountKobo)}</td>
                  <td className="whitespace-nowrap">{naira(t.commissionKobo)}</td>
                  <td className="whitespace-nowrap">{naira(t.payableKobo)}</td>
                  <td className="whitespace-nowrap">{naira(t.refundedKobo)}</td>
                </tr>
              ))}
              {!d.totals.length && (
                <tr>
                  <td colSpan={6}>No payments in this period.</td>
                </tr>
              )}
            </Rows>
            <div className="grid gap-6 lg:grid-cols-2">
              <Rows head={["Refunds", "Number", "Amount"]}>
                {d.refunds.map((r) => (
                  <tr key={r.kind + r.status}>
                    <td>
                      {words(r.kind)}, {words(r.status).toLowerCase()}
                    </td>
                    <td>{r.count}</td>
                    <td>{naira(r.amountKobo)}</td>
                  </tr>
                ))}
              </Rows>
              <Rows head={["Settlements", "Number", "Amount"]}>
                {d.settlements.map((s) => (
                  <tr key={s.status}>
                    <td>{words(s.status)}</td>
                    <td>{s.count}</td>
                    <td>{naira(s.amountKobo)}</td>
                  </tr>
                ))}
              </Rows>
            </div>
            {d.outOfBalance.length > 0 ? (
              <div className="space-y-2">
                <p className="font-medium text-destructive">These payments don't match the provider's balance. Investigate before settling.</p>
                <Rows head={["Payment", "Should be", "Recorded"]}>
                  {d.outOfBalance.map((o) => (
                    <tr key={o.id}>
                      <td>{o.reference}</td>
                      <td>{naira(o.expectedKobo)}</td>
                      <td>{naira(o.ledgerKobo)}</td>
                    </tr>
                  ))}
                </Rows>
              </div>
            ) : (
              <Note>Every payment matches what was recorded for its provider.</Note>
            )}
            {d.stalePayments.length > 0 && (
              <Rows head={["Waiting more than a day", "Amount", "Started"]}>
                {d.stalePayments.map((s) => (
                  <tr key={s.id}>
                    <td>
                      {s.description}
                      <span className="block text-muted-foreground">{s.reference}</span>
                    </td>
                    <td>{naira(s.amountKobo)}</td>
                    <td>{whenText(s.createdAt)}</td>
                  </tr>
                ))}
              </Rows>
            )}
          </div>
        )}
      </Loaded>
    </div>
  );
};

/* ---------------- commission ---------------- */

interface Rule {
  id: string;
  purpose: string;
  categoryCode: string | null;
  facility: { name: string } | null;
  partner: { name: string } | null;
  percentBps: number;
  fixedKobo: number;
  startsAt: string | null;
  endsAt: string | null;
  note: string | null;
  active: boolean;
}

const Commission = ({ canChange }: { canChange: boolean }) => {
  const rules = useLoad<{ data: Rule[] }>("/api/admin/money/commission");
  const meta = useLoad<DirectoryMeta>("/api/directory/meta");
  const facilities = useLoad<{ data: { id: string; name: string }[] }>("/api/admin/facilities?status=APPROVED&limit=100");
  const merchants = useLoad<{ data: { id: string; name: string }[] }>("/api/admin/organisations?kind=MERCHANT&status=APPROVED&limit=100");
  const { ask, dialog } = useAsk();
  const { busy, run } = useAction();
  const add = (purpose: "APPOINTMENT" | "PRODUCT_ORDER") =>
    ask({
      title: purpose === "APPOINTMENT" ? "Commission on visits" : "Commission on product orders",
      description: "The most specific rule wins: one provider, then a category, then everyone. Payments already taken keep their commission.",
      fields: [
        purpose === "APPOINTMENT"
          ? { key: "facilityId", label: "Facility", type: "choice", optional: true, blank: "Every facility", options: (facilities.data?.data ?? []).map((f) => [f.id, f.name]) }
          : { key: "partnerId", label: "Merchant", type: "choice", optional: true, blank: "Every merchant", options: (merchants.data?.data ?? []).map((f) => [f.id, f.name]) },
        ...(purpose === "APPOINTMENT"
          ? [
              {
                key: "categoryCode",
                label: "Category",
                type: "choice" as const,
                optional: true,
                blank: "Every category",
                options: (meta.data?.categories ?? []).map((c) => [c.code, c.name] as [string, string]),
              },
            ]
          : []),
        { key: "percent", label: "Percentage", type: "number", hint: "For example 7.5" },
        { key: "fixed", label: "Plus a fixed amount", type: "money", optional: true },
        { key: "startsAt", label: "Starts", type: "date", optional: true },
        { key: "endsAt", label: "Ends", type: "date", optional: true },
        { key: "note", label: "Note", type: "long", optional: true },
      ],
      confirm: "Add rule",
      done: "Commission rule added",
      action: async (v) => {
        await post("/api/admin/money/commission", {
          purpose,
          facilityId: v.facilityId || null,
          partnerId: v.partnerId || null,
          categoryCode: v.categoryCode || null,
          percentBps: toBps(v.percent),
          fixedKobo: v.fixed ? toKobo(v.fixed) : 0,
          startsAt: dayStart(v.startsAt),
          endsAt: dayEnd(v.endsAt),
          note: v.note || null,
        });
        await rules.reload();
      },
    });
  return (
    <Loaded state={rules}>
      {({ data }) => (
        <div className="space-y-4">
          {!data.some((r) => r.active) && <Note>No commission rule is in use, so clients can't pay through TakeHealth yet.</Note>}
          {canChange && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => add("APPOINTMENT")}>
                <Plus className="mr-2 h-4 w-4" />
                For visits
              </Button>
              <Button onClick={() => add("PRODUCT_ORDER")}>
                <Plus className="mr-2 h-4 w-4" />
                For product orders
              </Button>
            </div>
          )}
          {data.length > 0 && (
            <Rows head={["On", "Applies to", "Commission", "Dates", ""]}>
              {data.map((r) => (
                <tr key={r.id} className={r.active ? "" : "opacity-60"}>
                  <td>
                    {r.purpose === "APPOINTMENT" ? "Visits" : "Product orders"}
                    {r.note && <span className="block text-muted-foreground">{r.note}</span>}
                  </td>
                  <td>{r.facility?.name ?? r.partner?.name ?? meta.data?.categories.find((c) => c.code === r.categoryCode)?.name ?? r.categoryCode ?? "Everyone"}</td>
                  <td>
                    {r.percentBps / 100}%{r.fixedKobo > 0 && ` + ${naira(r.fixedKobo)}`}
                  </td>
                  <td>
                    {r.startsAt ? `from ${dateText(r.startsAt)}` : ""} {r.endsAt ? `until ${dateText(r.endsAt)}` : ""}
                    {!r.startsAt && !r.endsAt && "Always"}
                  </td>
                  <td className="text-right">
                    {canChange && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await patch(`/api/admin/money/commission/${r.id}`, { active: !r.active });
                            await rules.reload();
                          })
                        }
                      >
                        {r.active ? "Turn off" : "Turn on"}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </Rows>
          )}
          {dialog}
        </div>
      )}
    </Loaded>
  );
};

/* ---------------- plans and discounts ---------------- */

type AdminPlan = Plan & { active: boolean; graceDays: number; reminderDays: number };
interface Discount {
  id: string;
  code: string;
  plan: { name: string; audience: string } | null;
  percentBps: number | null;
  amountKobo: number | null;
  endsAt: string | null;
  maxUses: number | null;
  uses: number;
  active: boolean;
}
interface PlanData {
  plans: AdminPlan[];
  discounts: Discount[];
  enforced: Record<Plan["audience"], Record<string, string>>;
}
const planName = (p: { name: string; audience: string }) => `${p.name}, ${p.audience === "CLIENT" ? "clients" : "facilities"}`;

const Plans = ({ canChange }: { canChange: boolean }) => {
  const data = useLoad<PlanData>("/api/admin/money/plans");
  const [editing, setEditing] = useState<AdminPlan | null>(null);
  const { ask, dialog } = useAsk();
  const { busy, run } = useAction();
  const addDiscount = (plans: AdminPlan[]) =>
    ask({
      title: "Add a discount code",
      fields: [
        { key: "code", label: "Code" },
        { key: "planId", label: "Plan", type: "choice", optional: true, blank: "Every plan", options: plans.map((p) => [p.id, planName(p)]) },
        {
          key: "kind",
          label: "Takes off",
          type: "choice",
          value: "percent",
          options: [
            ["percent", "A percentage"],
            ["amount", "An amount in naira"],
          ],
        },
        { key: "value", label: "How much", type: "number" },
        { key: "endsAt", label: "Last day", type: "date", optional: true },
        { key: "maxUses", label: "How many times it can be used", type: "number", optional: true },
      ],
      confirm: "Add",
      done: "Discount added",
      action: async (v) => {
        await post("/api/admin/money/discounts", {
          code: v.code,
          planId: v.planId || null,
          ...(v.kind === "percent" ? { percentBps: toBps(v.value) } : { amountKobo: toKobo(v.value) }),
          endsAt: dayEnd(v.endsAt),
          maxUses: v.maxUses ? Number(v.maxUses) : null,
        });
        await data.reload();
      },
    });
  return (
    <Loaded state={data}>
      {({ plans, discounts, enforced }) => (
        <div className="space-y-8">
          {!plans.some((p) => p.prices.length) && <Note>No plan has a price yet, so none can be bought. Set prices to start selling.</Note>}
          {(["CLIENT", "FACILITY"] as const).map((audience) => (
            <div key={audience} className="space-y-3">
              <h2 className="font-serif text-xl font-semibold">{audience === "CLIENT" ? "For clients" : "For facilities"}</h2>
              <Rows head={["Plan", ...Object.values(CYCLES), "Benefits", ""]}>
                {plans
                  .filter((p) => p.audience === audience)
                  .map((p) => (
                    <tr key={p.id} className={p.active ? "" : "opacity-60"}>
                      <td className="font-medium">
                        {p.name}
                        {!p.active && <span className="block font-normal text-muted-foreground">Not for sale</span>}
                      </td>
                      {(Object.keys(CYCLES) as Cycle[]).map((c) => {
                        const price = p.prices.find((x) => x.cycle === c);
                        return (
                          <td key={c} className="whitespace-nowrap">
                            {price ? naira(price.amountKobo) : "No price"}
                          </td>
                        );
                      })}
                      <td>{p.entitlements.map((e) => (e.limit === null ? e.label : `${e.label}: ${e.limit}`)).join(", ")}</td>
                      <td className="text-right">
                        {canChange && (
                          <Button size="sm" variant="outline" onClick={() => setEditing(p)}>
                            Change
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
              </Rows>
            </div>
          ))}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-serif text-xl font-semibold">Discount codes</h2>
              {canChange && (
                <Button size="sm" onClick={() => addDiscount(plans)}>
                  <Plus className="mr-2 h-4 w-4" />
                  Add
                </Button>
              )}
            </div>
            {discounts.length ? (
              <Rows head={["Code", "Takes off", "Plan", "Used", "Until", ""]}>
                {discounts.map((d) => (
                  <tr key={d.id} className={d.active ? "" : "opacity-60"}>
                    <td className="font-medium">{d.code}</td>
                    <td>{d.percentBps != null ? `${d.percentBps / 100}%` : naira(d.amountKobo)}</td>
                    <td>{d.plan ? planName(d.plan) : "Every plan"}</td>
                    <td>
                      {d.uses}
                      {d.maxUses != null && ` of ${d.maxUses}`}
                    </td>
                    <td>{d.endsAt ? dateText(d.endsAt) : "No end"}</td>
                    <td className="text-right">
                      {canChange && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              await patch(`/api/admin/money/discounts/${d.id}`, { active: !d.active });
                              await data.reload();
                            })
                          }
                        >
                          {d.active ? "Turn off" : "Turn on"}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </Rows>
            ) : (
              <p className="text-sm text-muted-foreground">None yet.</p>
            )}
          </div>
          {editing && <PlanDialog plan={editing} enforced={enforced[editing.audience]} onClose={() => setEditing(null)} onSaved={data.reload} />}
          {dialog}
        </div>
      )}
    </Loaded>
  );
};

const PlanDialog = ({
  plan,
  enforced,
  onClose,
  onSaved,
}: {
  plan: AdminPlan;
  enforced: Record<string, string>;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) => {
  const { busy, run } = useAction();
  const { toast } = useToast();
  const [form, setForm] = useState({
    name: plan.name,
    description: plan.description ?? "",
    active: plan.active,
    graceDays: String(plan.graceDays),
    reminderDays: String(plan.reminderDays),
  });
  const [prices, setPrices] = useState<Record<Cycle, string>>(() => {
    const price = (c: Cycle) => {
      const p = plan.prices.find((x) => x.cycle === c);
      return p ? String(p.amountKobo / 100) : "";
    };
    return { MONTHLY: price("MONTHLY"), QUARTERLY: price("QUARTERLY"), ANNUAL: price("ANNUAL") };
  });
  const [benefits, setBenefits] = useState<{ key: string; label: string; limit: string }[]>(
    plan.entitlements.map((e) => ({ ...e, limit: e.limit === null ? "" : String(e.limit) })),
  );
  const change = (i: number, next: Partial<(typeof benefits)[number]>) => setBenefits(benefits.map((b, j) => (j === i ? { ...b, ...next } : b)));

  const save = () => {
    const priced = (Object.entries(prices) as [Cycle, string][]).filter(([, v]) => v.trim());
    if (priced.some(([, v]) => toKobo(v) === null)) return toast({ title: "Check the prices", description: "Type amounts in naira.", variant: "destructive" });
    void run(async () => {
      await put(`/api/admin/money/plans/${plan.id}`, {
        name: form.name,
        description: form.description || null,
        active: form.active,
        graceDays: Number(form.graceDays),
        reminderDays: Number(form.reminderDays),
        prices: priced.map(([cycle, v]) => ({ cycle, amountKobo: toKobo(v) })),
        entitlements: benefits.map(
          (b): Entitlement => ({
            key: b.key || b.label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60),
            label: b.label,
            limit: b.limit.trim() === "" ? null : Number(b.limit),
          }),
        ),
      });
      await onSaved();
      onClose();
    }, "Plan saved");
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{planName(plan)}</DialogTitle>
          <DialogDescription>New prices apply to the next payment. Plans already paid for don't change.</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <Text label="Name" value={form.name} onChange={(name) => setForm({ ...form, name })} />
          <Text label="Description" long value={form.description} onChange={(description) => setForm({ ...form, description })} />
          <div className="grid gap-4 sm:grid-cols-3">
            {(Object.keys(CYCLES) as Cycle[]).map((c) => (
              <Text key={c} label={`${CYCLES[c]}, in naira`} inputMode="decimal" hint="Empty means not sold" value={prices[c]} onChange={(v) => setPrices({ ...prices, [c]: v })} />
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Text label="Days of grace after it ends" inputMode="numeric" value={form.graceDays} onChange={(graceDays) => setForm({ ...form, graceDays })} />
            <Text label="Days before the end to remind" inputMode="numeric" value={form.reminderDays} onChange={(reminderDays) => setForm({ ...form, reminderDays })} />
          </div>
          <Tick label="For sale" checked={form.active} onChange={(active) => setForm({ ...form, active })} />
          <div className="space-y-3">
            <p className="text-sm font-medium">Benefits</p>
            <p className="text-sm text-muted-foreground">
              TakeHealth applies these limits by itself: {Object.values(enforced).join(", ").toLowerCase()}. Anything else is shown as a promise your team keeps. An empty limit means no
              limit.
            </p>
            {benefits.map((b, i) => (
              <div key={i} className="grid items-end gap-3 sm:grid-cols-[1fr_7rem_auto]">
                <Text label={enforced[b.key] ? `${enforced[b.key]} (applied)` : "Benefit"} value={b.label} onChange={(label) => change(i, { label })} />
                <Text label="Limit" inputMode="numeric" value={b.limit} onChange={(limit) => change(i, { limit })} />
                <Button size="icon" variant="outline" aria-label={`Remove ${b.label}`} onClick={() => setBenefits(benefits.filter((_, j) => j !== i))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              {Object.entries(enforced)
                .filter(([key]) => !benefits.some((b) => b.key === key))
                .map(([key, label]) => (
                  <Button key={key} size="sm" variant="outline" onClick={() => setBenefits([...benefits, { key, label, limit: "" }])}>
                    <Plus className="mr-2 h-4 w-4" />
                    {label}
                  </Button>
                ))}
              <Button size="sm" variant="outline" onClick={() => setBenefits([...benefits, { key: "", label: "", limit: "" }])}>
                <Plus className="mr-2 h-4 w-4" />
                Other benefit
              </Button>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button disabled={busy || benefits.some((b) => !b.label.trim())} onClick={save}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/* ---------------- subscriptions ---------------- */

interface SubscriptionRow {
  id: string;
  status: string;
  cycle: Cycle;
  currentPeriodEnd: string;
  overrideReason: string | null;
  plan: { name: string; audience: string };
  user: { name: string; email: string } | null;
  facility: { id: string; name: string } | null;
}

const Subscriptions = ({ canChange }: { canChange: boolean }) => {
  const [filter, setFilter] = useState({ status: "", audience: "", page: 1 });
  const list = useLoad<{ data: SubscriptionRow[]; meta: Meta }>(`/api/admin/money/subscriptions${query(filter)}`);
  const plans = useLoad<PlanData>("/api/admin/money/plans");
  const facilities = useLoad<{ data: { id: string; name: string; parent: object | null }[] }>("/api/admin/facilities?status=APPROVED&limit=100");
  const { ask, dialog } = useAsk();
  const grant = (audience: Plan["audience"]) =>
    ask({
      title: audience === "CLIENT" ? "Give a client a plan" : "Give a facility a plan",
      description: "No payment is taken. Any plan they have now is replaced.",
      fields: [
        audience === "CLIENT"
          ? { key: "email", label: "Client's email", type: "email" }
          : { key: "facilityId", label: "Facility", type: "choice", options: (facilities.data?.data ?? []).filter((f) => !f.parent).map((f) => [f.id, f.name]) },
        { key: "planId", label: "Plan", type: "choice", options: (plans.data?.plans ?? []).filter((p) => p.audience === audience).map((p) => [p.id, p.name]) },
        { key: "endsAt", label: "Last day", type: "date" },
        { key: "reason", label: "Reason", type: "long" },
      ],
      confirm: "Give plan",
      done: "Plan given",
      action: async (v) => {
        await post("/api/admin/money/subscriptions/grant", { ...v, cycle: "MONTHLY", endsAt: dayEnd(v.endsAt) });
        await list.reload();
      },
    });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-4">
        <div className="w-44">
          <Choice
            label="Status"
            value={filter.status}
            blank="All"
            options={["ACTIVE", "GRACE", "EXPIRED", "CANCELLED", "REPLACED"].map((s) => [s, s === "GRACE" ? "Payment due" : words(s)])}
            onChange={(status) => setFilter({ ...filter, status, page: 1 })}
          />
        </div>
        <div className="w-44">
          <Choice
            label="Of"
            value={filter.audience}
            blank="Everyone"
            options={[
              ["CLIENT", "Clients"],
              ["FACILITY", "Facilities"],
            ]}
            onChange={(audience) => setFilter({ ...filter, audience, page: 1 })}
          />
        </div>
        {canChange && (
          <>
            <Button variant="outline" onClick={() => grant("CLIENT")}>
              Give a client a plan
            </Button>
            <Button variant="outline" onClick={() => grant("FACILITY")}>
              Give a facility a plan
            </Button>
          </>
        )}
      </div>
      <Loaded state={list}>
        {({ data, meta }) =>
          data.length ? (
            <>
              <Rows head={["Who", "Plan", "Until", "Status", ""]}>
                {data.map((s) => (
                  <tr key={s.id}>
                    <td>
                      {s.facility?.name ?? s.user?.name}
                      {s.user && <span className="block text-muted-foreground">{s.user.email}</span>}
                    </td>
                    <td>
                      {planName(s.plan)}
                      <span className="block text-muted-foreground">{s.overrideReason ?? CYCLES[s.cycle]}</span>
                    </td>
                    <td className="whitespace-nowrap">{dateText(s.currentPeriodEnd)}</td>
                    <td>
                      <Status value={s.status} />
                    </td>
                    <td className="text-right">
                      {canChange && ["ACTIVE", "GRACE"].includes(s.status) && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            ask({
                              title: "Change the end date",
                              description: "Choose a past date to end it now.",
                              fields: [
                                { key: "endsAt", label: "Last day", type: "date", value: s.currentPeriodEnd.slice(0, 10) },
                                { key: "reason", label: "Reason", type: "long" },
                              ],
                              confirm: "Save",
                              done: "Subscription changed",
                              action: async (v) => {
                                await patch(`/api/admin/money/subscriptions/${s.id}`, { endsAt: dayEnd(v.endsAt), reason: v.reason });
                                await list.reload();
                              },
                            })
                          }
                        >
                          Change end date
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </Rows>
              <Pages meta={meta} onPage={(page) => setFilter({ ...filter, page })} />
            </>
          ) : (
            <Empty title="No subscriptions here" />
          )
        }
      </Loaded>
      {dialog}
    </div>
  );
};

export default Money;
