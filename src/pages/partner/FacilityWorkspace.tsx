import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { Choice, Empty, Loaded, Note, Pages, Rows, Status, Title } from "@/components/ecosystem/common";
import { MoveDialog } from "@/components/ecosystem/SlotPicker";
import { SubscriptionPanel } from "@/components/ecosystem/Subscription";
import { Bank, Documents, StatusCard, Submit } from "@/components/partner/Application";
import { DetailsForm, ListingForm } from "@/components/partner/FacilityForms";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAsk, type AskField } from "@/hooks/useAsk";
import { useAction, useLoad } from "@/hooks/useLoad";
import {
  dateText,
  naira,
  patch,
  post,
  query,
  remove,
  toKobo,
  whenText,
  words,
  type Insurer,
  type Meta,
  type MyFacility,
  type Permission,
  type PublicService,
  type Settlement,
} from "@/services/ecosystem";

const PERMISSIONS: [Permission, string][] = [
  ["PROFILE", "Change the application and public details"],
  ["DOCUMENTS", "Open and upload documents"],
  ["SERVICES", "Change services and prices"],
  ["BOOKINGS", "See and manage bookings"],
  ["FINANCE", "See money, change the bank account, plan and claims"],
  ["STAFF", "Add and remove staff"],
];

const FacilityWorkspace = () => {
  const { id } = useParams();
  const base = `/api/partner/facilities/${id}`;
  const facility = useLoad<MyFacility>(base);
  return (
    <Layout>
      <div className="container mx-auto max-w-6xl space-y-6 px-4 py-10 md:px-8">
        <Link to="/partner" className="text-sm font-medium text-primary hover:underline">
          All my organisations
        </Link>
        <Loaded state={facility}>{(f) => <Workspace key={f.id} base={base} facility={f} reload={facility.reload} />}</Loaded>
      </div>
    </Layout>
  );
};

const Workspace = ({ base, facility: f, reload }: { base: string; facility: MyFacility; reload: () => Promise<void> }) => {
  const [params, setParams] = useSearchParams();
  const can = (p: Permission) => f.me.isOwner || f.me.permissions.includes(p);
  const opened = ["APPROVED", "SUSPENDED"].includes(f.status);
  const tabs: [key: string, label: string, content: JSX.Element][] = [
    ["details", "Application", <DetailsForm base={base} facility={f} disabled={!f.editable || !can("PROFILE")} onSaved={reload} />],
    ["listing", "Public listing", <ListingForm base={base} facility={f} disabled={!can("PROFILE")} onSaved={reload} />],
    ["services", "Services", <Services base={base} canChange={can("SERVICES")} onChange={reload} />],
    ["documents", "Documents", <Documents base={base} app={f} canChange={can("DOCUMENTS")} onChange={reload} />],
    ...((f.editable && can("PROFILE") ? [["send", "Send", <Submit base={base} app={f} onChange={reload} />]] : []) as [string, string, JSX.Element][]),
    ...((opened && can("BOOKINGS") ? [["bookings", "Bookings", <Bookings base={base} facility={f} canClaim={can("FINANCE")} />]] : []) as [string, string, JSX.Element][]),
    ...((can("STAFF") ? [["team", "Team", <Team base={base} />]] : []) as [string, string, JSX.Element][]),
    ...((opened && !f.parentId ? [["branches", "Branches", <Branches facility={f} canAdd={can("PROFILE")} />]] : []) as [string, string, JSX.Element][]),
    ...((opened && can("FINANCE")
      ? [
          ["money", "Money", <Money base={base} facility={f} onChange={reload} />],
          ["insurance", "Insurance", <Insurance base={base} />],
        ]
      : []) as [string, string, JSX.Element][]),
    ...((opened && can("FINANCE") && !f.parentId ? [["plan", "Plan", <SubscriptionPanel base={base} audience="FACILITY" />]] : []) as [string, string, JSX.Element][]),
  ];
  const wanted = params.get("tab");
  const tab = tabs.some(([k]) => k === wanted) ? wanted! : opened && can("BOOKINGS") ? "bookings" : "details";
  return (
    <>
      <Title
        title={f.name}
        action={
          f.listed && (
            <Button variant="outline" asChild>
              <Link to={`/facilities/${f.id}`}>See the public page</Link>
            </Button>
          )
        }
      />
      <StatusCard app={f} />
      <Tabs value={tab} onValueChange={(t) => setParams({ tab: t }, { replace: true })}>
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
    </>
  );
};

type Service = PublicService & { active: boolean };

const Services = ({ base, canChange, onChange }: { base: string; canChange: boolean; onChange: () => Promise<unknown> }) => {
  const services = useLoad<{ data: Service[] }>(`${base}/services`);
  const { ask, dialog } = useAsk();
  const { busy, run } = useAction();
  const refresh = () => Promise.all([services.reload(), onChange()]);
  const edit = (s?: Service) =>
    ask({
      title: s ? "Change service" : "Add a service",
      fields: [
        { key: "name", label: "Name", value: s?.name },
        { key: "description", label: "Description", type: "long", optional: true, value: s?.description ?? "" },
        {
          key: "price",
          label: "Price",
          type: "money",
          optional: true,
          hint: "Leave empty to show “Price on request”. Online payment needs a price.",
          value: s?.priceKobo != null ? String(s.priceKobo / 100) : "",
        },
        { key: "duration", label: "Minutes it takes", type: "number", optional: true, value: s?.durationMinutes ? String(s.durationMinutes) : "" },
      ],
      confirm: "Save",
      done: "Service saved",
      action: async (v) => {
        const body = {
          name: v.name,
          description: v.description || null,
          priceKobo: v.price ? toKobo(v.price) : null,
          durationMinutes: v.duration ? Number(v.duration) : null,
        };
        await (s ? patch(`${base}/services/${s.id}`, body) : post(`${base}/services`, body));
        await refresh();
      },
    });
  return (
    <Loaded state={services}>
      {({ data }) => (
        <div className="space-y-4">
          {canChange && (
            <Button onClick={() => edit()}>
              <Plus className="mr-2 h-4 w-4" />
              Add a service
            </Button>
          )}
          {data.length ? (
            <Rows head={["Service", "Price", "Time", "Shown", ""]}>
              {data.map((s) => (
                <tr key={s.id}>
                  <td>
                    <span className="font-medium">{s.name}</span>
                    {s.description && <span className="block text-muted-foreground">{s.description}</span>}
                  </td>
                  <td className="whitespace-nowrap">{naira(s.priceKobo)}</td>
                  <td className="whitespace-nowrap">{s.durationMinutes ? `${s.durationMinutes} min` : "Not set"}</td>
                  <td>{s.active ? "Yes" : "No"}</td>
                  <td className="whitespace-nowrap text-right">
                    {canChange && (
                      <>
                        <Button size="sm" variant="ghost" onClick={() => edit(s)}>
                          Change
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              await patch(`${base}/services/${s.id}`, { active: !s.active });
                              await refresh();
                            })
                          }
                        >
                          {s.active ? "Hide" : "Show"}
                        </Button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </Rows>
          ) : (
            <Empty title="No services yet">Add at least one before sending your application.</Empty>
          )}
          {dialog}
        </div>
      )}
    </Loaded>
  );
};

interface FacilityBooking {
  id: string;
  scheduledAt: string;
  status: string;
  notes: string | null;
  cancelReason: string | null;
  paymentMethod: string | null;
  paymentStatus: string | null;
  priceKobo: number | null;
  facilityService: { name: string } | null;
  patient: { firstName: string; lastName: string; phone: string | null };
}

const Bookings = ({ base, facility, canClaim }: { base: string; facility: MyFacility; canClaim: boolean }) => {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const bookings = useLoad<{ data: FacilityBooking[]; meta: Meta }>(`${base}/bookings${query({ status, page, limit: 20 })}`);
  const { ask, dialog } = useAsk();
  const { busy, run } = useAction();
  const [moving, setMoving] = useState<FacilityBooking | null>(null);

  const act = (b: FacilityBooking, action: string, reason?: string) => async () => {
    await post(`${base}/bookings/${b.id}/status`, { action, ...(reason ? { reason } : {}) });
    await bookings.reload();
  };
  const buttons = (b: FacilityBooking): [string, () => void][] => {
    const past = new Date(b.scheduledAt) <= new Date();
    const active = ["PENDING", "CONFIRMED", "RESCHEDULED"].includes(b.status);
    const unpaidOnline = b.paymentMethod === "PLATFORM" && b.paymentStatus !== "PAID";
    return [
      ...(["PENDING", "RESCHEDULED"].includes(b.status) && !unpaidOnline ? [["Confirm", () => run(act(b, "CONFIRM"), "Booking confirmed")] as [string, () => void]] : []),
      ...(past && ["CONFIRMED", "RESCHEDULED"].includes(b.status)
        ? ([
            ["Done", () => run(act(b, "COMPLETE"), "Visit marked complete")],
            ["Missed", () => run(act(b, "NO_SHOW"), "Visit marked as missed")],
          ] as [string, () => void][])
        : []),
      ...(active && !past ? [["Move", () => setMoving(b)] as [string, () => void]] : []),
      ...(active
        ? [
            [
              "Decline",
              () =>
                ask({
                  title: "Decline this booking?",
                  description: b.paymentStatus === "PAID" && b.paymentMethod === "PLATFORM" ? "The client has paid. TakeHealth will refund them." : undefined,
                  fields: [{ key: "reason", label: "Reason, shown to the client", type: "long" }],
                  confirm: "Decline",
                  danger: true,
                  done: "Booking declined",
                  action: (v) => act(b, "DECLINE", v.reason)(),
                }),
            ] as [string, () => void],
          ]
        : []),
      ...(b.paymentMethod === "DIRECT" && b.paymentStatus === "UNPAID" && b.status !== "CANCELLED"
        ? [
            [
              "Record payment",
              () =>
                ask({
                  title: "Record a payment made at your facility",
                  fields: [{ key: "amount", label: "Amount", type: "money", value: b.priceKobo ? String(b.priceKobo / 100) : "" }],
                  confirm: "Record",
                  done: "Payment recorded",
                  action: async (v) => {
                    await post(`${base}/bookings/${b.id}/direct-payment`, { amountKobo: toKobo(v.amount) });
                    await bookings.reload();
                  },
                }),
            ] as [string, () => void],
          ]
        : []),
      ...(canClaim && b.status === "COMPLETED"
        ? [
            [
              "Claim insurance",
              () =>
                ask({
                  title: "Claim this visit from the client's insurer",
                  fields: [
                    { key: "amount", label: "Amount", type: "money", value: b.priceKobo ? String(b.priceKobo / 100) : "" },
                    { key: "note", label: "Note", type: "long", optional: true, hint: "Don't include medical details." },
                  ],
                  confirm: "Send claim",
                  done: "Claim sent",
                  action: (v) => post(`${base}/claims`, { bookingId: b.id, amountKobo: toKobo(v.amount), note: v.note || undefined }),
                }),
            ] as [string, () => void],
          ]
        : []),
    ];
  };

  return (
    <div className="space-y-4">
      <div className="w-56">
        <Choice
          label="Show"
          value={status}
          onChange={(s) => {
            setStatus(s);
            setPage(1);
          }}
          blank="All bookings"
          options={["PENDING", "CONFIRMED", "RESCHEDULED", "COMPLETED", "CANCELLED", "NO_SHOW"].map((s) => [s, s === "NO_SHOW" ? "Missed" : words(s)])}
        />
      </div>
      <Loaded state={bookings}>
        {({ data, meta }) =>
          data.length ? (
            <>
              <Rows head={["When", "Client", "Service", "Payment", "Status", ""]}>
                {data.map((b) => (
                  <tr key={b.id}>
                    <td className="whitespace-nowrap">{whenText(b.scheduledAt)}</td>
                    <td>
                      {b.patient.firstName} {b.patient.lastName}
                      {b.patient.phone && (
                        <a href={`tel:${b.patient.phone}`} className="block text-primary hover:underline">
                          {b.patient.phone}
                        </a>
                      )}
                      {b.notes && <span className="block max-w-xs text-muted-foreground">{b.notes}</span>}
                    </td>
                    <td>{b.facilityService?.name ?? "Visit"}</td>
                    <td>
                      {naira(b.priceKobo)}
                      <span className="block text-muted-foreground">
                        {b.paymentMethod === "PLATFORM" ? "Online" : "At the visit"}, {(b.paymentStatus ?? "unpaid").toLowerCase().replace(/_/g, " ")}
                      </span>
                    </td>
                    <td>
                      <Status value={b.status} />
                    </td>
                    <td>
                      <div className="flex flex-wrap justify-end gap-1">
                        {buttons(b).map(([label, onClick]) => (
                          <Button key={label} size="sm" variant="outline" disabled={busy} onClick={onClick}>
                            {label}
                          </Button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </Rows>
              <Pages meta={meta} onPage={setPage} />
            </>
          ) : (
            <Empty title="No bookings here">{facility.listed ? "New bookings appear here as soon as clients make them." : "Clients can book once your listing is public."}</Empty>
          )
        }
      </Loaded>
      {moving && (
        <MoveDialog
          facilityId={facility.id}
          onClose={() => setMoving(null)}
          onMove={async (scheduledAt) => {
            await post(`${base}/bookings/${moving.id}/reschedule`, { scheduledAt });
            await bookings.reload();
          }}
        />
      )}
      {dialog}
    </div>
  );
};

interface StaffMember {
  id: string;
  isOwner: boolean;
  permissions: Permission[];
  user: { name: string; email: string };
}

const Team = ({ base }: { base: string }) => {
  const staff = useLoad<{ data: StaffMember[] }>(`${base}/staff`);
  const { ask, dialog } = useAsk();
  const permissions = (value = ""): AskField => ({ key: "permissions", label: "What they can do", type: "many", options: PERMISSIONS, value });
  const list = (v: Record<string, string>) => (v.permissions ? v.permissions.split(",") : []);
  return (
    <Loaded state={staff}>
      {({ data }) => (
        <div className="space-y-4">
          <Button
            onClick={() =>
              ask({
                title: "Add someone to your team",
                description: "They need their own account first. They can create one on the facilities and partners page.",
                fields: [{ key: "email", label: "Their email", type: "email" }, permissions()],
                confirm: "Add",
                done: "Added to your team",
                action: async (v) => {
                  await post(`${base}/staff`, { email: v.email, permissions: list(v) });
                  await staff.reload();
                },
              })
            }
          >
            <Plus className="mr-2 h-4 w-4" />
            Add someone
          </Button>
          <Rows head={["Name", "Access", ""]}>
            {data.map((m) => (
              <tr key={m.id}>
                <td>
                  <span className="font-medium">{m.user.name}</span>
                  <span className="block text-muted-foreground">{m.user.email}</span>
                </td>
                <td>{m.isOwner ? "Owner: everything" : PERMISSIONS.filter(([p]) => m.permissions.includes(p)).map(([, t]) => t).join("; ") || "Can only see the facility"}</td>
                <td className="whitespace-nowrap text-right">
                  {!m.isOwner && (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          ask({
                            title: `What ${m.user.name} can do`,
                            fields: [permissions(m.permissions.join(","))],
                            confirm: "Save",
                            done: "Access changed",
                            action: async (v) => {
                              await patch(`${base}/staff/${m.id}`, { permissions: list(v) });
                              await staff.reload();
                            },
                          })
                        }
                      >
                        Change
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          ask({
                            title: `Remove ${m.user.name}?`,
                            description: "They lose access straight away.",
                            confirm: "Remove",
                            danger: true,
                            done: "Access removed",
                            action: async () => {
                              await remove(`${base}/staff/${m.id}`);
                              await staff.reload();
                            },
                          })
                        }
                      >
                        Remove
                      </Button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </Rows>
          {dialog}
        </div>
      )}
    </Loaded>
  );
};

const Branches = ({ facility, canAdd }: { facility: MyFacility; canAdd: boolean }) => {
  const { ask, dialog } = useAsk();
  const navigate = useNavigate();
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Each branch has its own address, licences, services and bookings, and is checked before it is shown.</p>
      {canAdd && (
        <Button
          onClick={() =>
            ask({
              title: "Add a branch",
              fields: [{ key: "name", label: "Branch name" }],
              confirm: "Start",
              action: async (v) =>
                navigate(`/partner/facilities/${(await post<{ id: string }>("/api/partner/facilities", { ...v, parentId: facility.id })).id}`),
            })
          }
        >
          <Plus className="mr-2 h-4 w-4" />
          Add a branch
        </Button>
      )}
      {facility.branches.map((b) => (
        <Link key={b.id} to={`/partner/facilities/${b.id}`} className="flex items-center justify-between rounded-lg border p-4 hover:bg-muted/50">
          <span>
            <span className="font-medium">{b.name}</span>
            <span className="block text-sm text-muted-foreground">{[b.city, b.state].filter(Boolean).join(", ")}</span>
          </span>
          <Status value={b.status} />
        </Link>
      ))}
      {dialog}
    </div>
  );
};

interface Finance {
  owedKobo: number;
  transactions: {
    reference: string;
    method: string;
    description: string;
    amountKobo: number;
    commissionKobo: number;
    payableKobo: number;
    refundedKobo: number;
    status: string;
    paidAt: string | null;
  }[];
  settlements: Settlement[];
}

export const Settlements = ({ rows }: { rows: Settlement[] }) =>
  rows.length ? (
    <Rows head={["Settlement", "Amount", "Status", "Bank reference"]}>
      {rows.map((s) => (
        <tr key={s.reference}>
          <td>
            {s.reference}
            <span className="block text-muted-foreground">{dateText(s.paidAt ?? s.createdAt)}</span>
          </td>
          <td className="whitespace-nowrap">{naira(s.amountKobo)}</td>
          <td>
            <Status value={s.status} />
          </td>
          <td>{s.bankReference ?? "Not paid yet"}</td>
        </tr>
      ))}
    </Rows>
  ) : (
    <p className="text-sm text-muted-foreground">No settlements yet.</p>
  );

const Money = ({ base, facility, onChange }: { base: string; facility: MyFacility; onChange: () => Promise<unknown> }) => {
  const finance = useLoad<Finance>(`${base}/finance`);
  return (
    <Loaded state={finance}>
      {(m) => (
        <div className="space-y-6">
          <Card>
            <CardContent className="p-5">
              <p className="text-sm text-muted-foreground">TakeHealth owes you</p>
              <p className="text-3xl font-bold">{naira(m.owedKobo)}</p>
              <p className="text-sm text-muted-foreground">Online payments after commission and refunds, not yet settled.</p>
            </CardContent>
          </Card>
          <Bank base={base} app={facility} onChange={onChange} />
          <h2 className="font-serif text-lg font-semibold">Payments</h2>
          {m.transactions.length ? (
            <Rows head={["Date", "For", "Client paid", "Commission", "Yours", "Status"]}>
              {m.transactions.map((t) => (
                <tr key={t.reference}>
                  <td className="whitespace-nowrap">{t.paidAt && dateText(t.paidAt)}</td>
                  <td>
                    {t.description}
                    <span className="block text-muted-foreground">{t.method === "DIRECT" ? "Paid to you at the visit" : t.reference}</span>
                  </td>
                  <td className="whitespace-nowrap">{naira(t.amountKobo)}</td>
                  <td className="whitespace-nowrap">{t.method === "DIRECT" ? "None" : naira(t.commissionKobo)}</td>
                  <td className="whitespace-nowrap">{naira(t.method === "DIRECT" ? t.amountKobo : t.payableKobo)}</td>
                  <td>
                    <Status value={t.status} />
                    {t.refundedKobo > 0 && <span className="block text-muted-foreground">{naira(t.refundedKobo)} refunded</span>}
                  </td>
                </tr>
              ))}
            </Rows>
          ) : (
            <p className="text-sm text-muted-foreground">No payments yet.</p>
          )}
          <h2 className="font-serif text-lg font-semibold">Settlements</h2>
          <Settlements rows={m.settlements} />
        </div>
      )}
    </Loaded>
  );
};

interface FacilityInsurance {
  networks: { id: string; status: string; accreditationNumber: string | null; expiresAt: string | null; partner: { id: string; name: string } }[];
  claims: { id: string; reference: string; amountKobo: number; approvedKobo: number | null; status: string; note: string | null; createdAt: string; partner: { name: string } }[];
}

const Insurance = ({ base }: { base: string }) => {
  const mine = useLoad<FacilityInsurance>(`${base}/insurance`);
  const insurers = useLoad<{ data: Insurer[] }>("/api/directory/insurers");
  const { ask, dialog } = useAsk();
  return (
    <Loaded state={mine}>
      {({ networks, claims }) => (
        <div className="space-y-6">
          <Note>An insurer appears on your public page only after it, or TakeHealth, confirms your accreditation.</Note>
          <Button
            disabled={!insurers.data?.data.length}
            onClick={() =>
              ask({
                title: "Add an insurer you are accredited with",
                fields: [
                  { key: "partnerId", label: "Insurer", type: "choice", options: (insurers.data?.data ?? []).map((i) => [i.id, i.name]) },
                  { key: "accreditationNumber", label: "Accreditation number" },
                ],
                confirm: "Send to be checked",
                done: "Sent to be checked",
                action: async (v) => {
                  await post(`${base}/networks`, v);
                  await mine.reload();
                },
              })
            }
          >
            <Plus className="mr-2 h-4 w-4" />
            Add an insurer
          </Button>
          {networks.length > 0 && (
            <Rows head={["Insurer", "Number", "Until", "Status"]}>
              {networks.map((n) => (
                <tr key={n.id}>
                  <td className="font-medium">{n.partner.name}</td>
                  <td>{n.accreditationNumber}</td>
                  <td>{n.expiresAt ? dateText(n.expiresAt) : "Not given"}</td>
                  <td>
                    <Status value={n.status} />
                  </td>
                </tr>
              ))}
            </Rows>
          )}
          <h2 className="font-serif text-lg font-semibold">Claims</h2>
          {claims.length ? (
            <Rows head={["Claim", "Insurer", "Claimed", "Approved", "Status"]}>
              {claims.map((c) => (
                <tr key={c.id}>
                  <td>
                    {c.reference}
                    <span className="block text-muted-foreground">{dateText(c.createdAt)}</span>
                  </td>
                  <td>{c.partner.name}</td>
                  <td className="whitespace-nowrap">{naira(c.amountKobo)}</td>
                  <td className="whitespace-nowrap">{c.approvedKobo == null ? "Not decided" : naira(c.approvedKobo)}</td>
                  <td>
                    <Status value={c.status} />
                    {c.note && <span className="block text-muted-foreground">{c.note}</span>}
                  </td>
                </tr>
              ))}
            </Rows>
          ) : (
            <p className="text-sm text-muted-foreground">Claim a visit from the Bookings tab once it is marked done.</p>
          )}
          {dialog}
        </div>
      )}
    </Loaded>
  );
};

export default FacilityWorkspace;
