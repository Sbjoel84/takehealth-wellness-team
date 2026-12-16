import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { Choice, Empty, Loaded, Note, Rows, Status, Text, Title } from "@/components/ecosystem/common";
import { Bank, Documents, StatusCard, Submit } from "@/components/partner/Application";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { networkQuestion, useAsk } from "@/hooks/useAsk";
import { useAction, useLoad } from "@/hooks/useLoad";
import { dateText, naira, patch, post, STATES, toKobo, words, type Order, type Organisation, type Product, type Settlement } from "@/services/ecosystem";
import { Settlements } from "./FacilityWorkspace";

type Tab = [key: string, label: string, content: JSX.Element];

const OrganisationWorkspace = () => {
  const { id } = useParams();
  const base = `/api/partner/organisations/${id}`;
  const organisation = useLoad<Organisation>(base);
  return (
    <Layout>
      <div className="container mx-auto max-w-6xl space-y-6 px-4 py-10 md:px-8">
        <Link to="/partner" className="text-sm font-medium text-primary hover:underline">
          All my organisations
        </Link>
        <Loaded state={organisation}>
          {(o) => (
            <>
              <Title title={o.name} subtitle={o.kind === "HMO" ? "HMO" : words(o.kind)} />
              <StatusCard app={o} />
              {o.listed && o.kind === "MERCHANT" ? (
                <Shop base={base} organisation={o} reload={organisation.reload} />
              ) : o.listed ? (
                <Insurer base={base} organisation={o} reload={organisation.reload} />
              ) : (
                <Workspace tabs={applicationTabs(base, o, organisation.reload)} />
              )}
            </>
          )}
        </Loaded>
      </div>
    </Layout>
  );
};

const applicationTabs = (base: string, o: Organisation, reload: () => Promise<void>): Tab[] => [
  ["details", "Application", <Details base={base} organisation={o} reload={reload} />],
  ["documents", "Documents", <Documents base={base} app={o} canChange onChange={reload} />],
  ...((o.editable ? [["send", "Send", <Submit base={base} app={o} onChange={reload} />]] : []) as Tab[]),
];

const Workspace = ({ tabs }: { tabs: Tab[] }) => {
  const [params, setParams] = useSearchParams();
  const wanted = params.get("tab");
  return (
    <Tabs value={tabs.some(([k]) => k === wanted) ? wanted! : tabs[0][0]} onValueChange={(tab) => setParams({ tab }, { replace: true })}>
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
  );
};

const Details = ({ base, organisation, reload }: { base: string; organisation: Organisation; reload: () => Promise<void> }) => {
  const [draft, setDraft] = useState<Partial<Organisation>>({});
  const { busy, run } = useAction();
  const o = { ...organisation, ...draft };
  const disabled = !organisation.editable;
  const save = (changes: Partial<Organisation>) =>
    run(async () => {
      await patch(base, changes);
      await reload();
      setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !(k in changes))));
    }, "Saved");
  const text = (key: keyof Organisation, label: string, more: object = {}) => (
    <Text label={label} value={o[key] as string | null} disabled={disabled} onChange={(v) => setDraft({ ...draft, [key]: v })} {...more} />
  );
  return (
    <div className="space-y-4">
      {disabled && <Note>These details are fixed once sent. Contact TakeHealth to correct one.</Note>}
      <Card>
        <CardContent className="grid gap-4 p-5 sm:grid-cols-2">
          {text("name", "Name")}
          {text("registrationNumber", "Business registration number (CAC)")}
          {text("contactName", "Contact person")}
          {text("contactPhone", "Contact phone", { type: "tel" })}
          {text("contactEmail", "Contact email", { type: "email" })}
          {text("website", "Website (optional)", { type: "url", placeholder: "https://" })}
          <Choice label="State" value={o.state} disabled={disabled || busy} blank="Choose" options={STATES} onChange={(state) => save({ state: state || null })} />
          {text("address", "Address")}
          <div className="sm:col-span-2">{text("description", "About you (optional)", { long: true })}</div>
        </CardContent>
      </Card>
      {!disabled && (
        <Button disabled={busy || !Object.keys(draft).length} onClick={() => save(draft)}>
          {busy ? "Saving…" : "Save"}
        </Button>
      )}
    </div>
  );
};

/* ---------------- insurers and HMOs ---------------- */

interface PlanRow {
  id: string;
  name: string;
  description: string | null;
  coverage: string[];
  active: boolean;
}
interface InsurerData {
  plans: PlanRow[];
  networks: { id: string; status: string; accreditationNumber: string | null; evidence: string | null; expiresAt: string | null; facility: { name: string; state: string | null } }[];
  members: { id: string; memberNumber: string; holderName: string; validUntil: string | null; status: string; plan: { name: string } | null }[];
  eligibility: { id: string; service: string; status: string; createdAt: string; facility: { name: string }; clientInsurance: { holderName: string; memberNumber: string } }[];
  claims: {
    id: string;
    reference: string;
    amountKobo: number;
    approvedKobo: number | null;
    status: string;
    note: string | null;
    createdAt: string;
    facility: { name: string };
    clientInsurance: { holderName: string; memberNumber: string };
  }[];
  report: { status: string; count: number; claimedKobo: number; approvedKobo: number }[];
}

const Insurer = ({ base, organisation, reload }: { base: string; organisation: Organisation; reload: () => Promise<void> }) => {
  const data = useLoad<InsurerData>(`${base}/insurance`);
  const { ask, dialog } = useAsk();
  const { busy, run } = useAction();
  const send = async (path: string, body: object) => {
    await post(`${base}/${path}`, body);
    await data.reload();
  };
  const refuse = (title: string, path: string, body: object) =>
    ask({ title, fields: [{ key: "note", label: "Reason", type: "long" }], confirm: "Confirm", danger: true, done: "Saved", action: ({ note }) => send(path, { ...body, note }) });
  const editPlan = (p?: PlanRow) =>
    ask({
      title: p ? "Change plan" : "Add a plan",
      fields: [
        { key: "name", label: "Name", value: p?.name },
        { key: "description", label: "Description", type: "long", optional: true, value: p?.description ?? "" },
        { key: "coverage", label: "What it covers, one per line", type: "long", optional: true, value: p?.coverage.join("\n") },
        { key: "active", label: "Shown to clients", type: "choice", value: p?.active === false ? "no" : "yes", options: [["yes", "Yes"], ["no", "No"]] },
      ],
      confirm: "Save",
      done: "Plan saved",
      action: async (v) => {
        const body = {
          name: v.name,
          description: v.description || null,
          coverage: v.coverage.split("\n").map((c) => c.trim()).filter(Boolean),
          active: v.active === "yes",
        };
        await (p ? patch(`${base}/plans/${p.id}`, body) : post(`${base}/plans`, body));
        await data.reload();
      },
    });
  const small = (label: string, onClick: () => void) => (
    <Button key={label} size="sm" variant="outline" disabled={busy} onClick={onClick}>
      {label}
    </Button>
  );

  return (
    <Loaded state={data}>
      {(d) => (
        <>
          <Workspace
            tabs={[
              [
                "claims",
                "Claims",
                <div className="space-y-6">
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {d.report.map((r) => (
                      <Card key={r.status}>
                        <CardContent className="space-y-1 p-4 text-sm">
                          <Status value={r.status} />
                          <p className="text-xl font-bold">{r.count}</p>
                          <p className="text-muted-foreground">
                            {naira(r.claimedKobo)} claimed, {naira(r.approvedKobo)} approved
                          </p>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                  {d.claims.length ? (
                    <Rows head={["Claim", "Member", "Facility", "Amount", "Status", ""]}>
                      {d.claims.map((c) => (
                        <tr key={c.id}>
                          <td>
                            {c.reference}
                            <span className="block text-muted-foreground">{dateText(c.createdAt)}</span>
                          </td>
                          <td>
                            {c.clientInsurance.holderName}
                            <span className="block text-muted-foreground">{c.clientInsurance.memberNumber}</span>
                          </td>
                          <td>{c.facility.name}</td>
                          <td className="whitespace-nowrap">
                            {naira(c.amountKobo)}
                            {c.approvedKobo != null && <span className="block text-muted-foreground">{naira(c.approvedKobo)} approved</span>}
                          </td>
                          <td>
                            <Status value={c.status} />
                            {c.note && <span className="block max-w-xs text-muted-foreground">{c.note}</span>}
                          </td>
                          <td>
                            <div className="flex flex-wrap justify-end gap-1">
                              {c.status === "SUBMITTED" && small("Start review", () => run(() => send(`claims/${c.id}`, { status: "IN_REVIEW" })))}
                              {["SUBMITTED", "IN_REVIEW"].includes(c.status) && (
                                <>
                                  {small("Approve", () =>
                                    ask({
                                      title: `Approve ${c.reference}`,
                                      fields: [
                                        { key: "amount", label: "Amount approved", type: "money", value: String(c.amountKobo / 100) },
                                        { key: "note", label: "Note", type: "long", optional: true },
                                      ],
                                      confirm: "Approve",
                                      done: "Claim approved",
                                      action: (v) => send(`claims/${c.id}`, { status: "APPROVED", approvedKobo: toKobo(v.amount), note: v.note || undefined }),
                                    }),
                                  )}
                                  {small("Refuse", () => refuse(`Refuse ${c.reference}`, `claims/${c.id}`, { status: "REJECTED" }))}
                                </>
                              )}
                              {c.status === "APPROVED" && small("Mark paid", () => run(() => send(`claims/${c.id}`, { status: "PAID" }), "Claim marked paid"))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </Rows>
                  ) : (
                    <Empty title="No claims yet" />
                  )}
                </div>,
              ],
              [
                "checks",
                "Cover questions",
                d.eligibility.length ? (
                  <Rows head={["Member", "Service", "Facility", "Answer", ""]}>
                    {d.eligibility.map((e) => (
                      <tr key={e.id}>
                        <td>
                          {e.clientInsurance.holderName}
                          <span className="block text-muted-foreground">{e.clientInsurance.memberNumber}</span>
                        </td>
                        <td>{e.service}</td>
                        <td>{e.facility.name}</td>
                        <td>
                          <Status value={e.status} />
                        </td>
                        <td>
                          {e.status === "PENDING" && (
                            <div className="flex justify-end gap-1">
                              {small("Covered", () => run(() => send(`eligibility/${e.id}`, { status: "ELIGIBLE" }), "Answer sent"))}
                              {small("Not covered", () => refuse("Why isn't it covered?", `eligibility/${e.id}`, { status: "NOT_ELIGIBLE" }))}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </Rows>
                ) : (
                  <Empty title="No questions yet" />
                ),
              ],
              [
                "members",
                "Members",
                d.members.length ? (
                  <Rows head={["Member", "Plan", "Valid until", "Status", ""]}>
                    {d.members.map((m) => (
                      <tr key={m.id}>
                        <td>
                          {m.holderName}
                          <span className="block text-muted-foreground">{m.memberNumber}</span>
                        </td>
                        <td>{m.plan?.name ?? "Not given"}</td>
                        <td>{m.validUntil ? dateText(m.validUntil) : "Not given"}</td>
                        <td>
                          <Status value={m.status} />
                        </td>
                        <td>
                          <div className="flex justify-end gap-1">
                            {m.status !== "VERIFIED" &&
                              small("Confirm", () =>
                                ask({
                                  title: `Confirm ${m.holderName}`,
                                  description: "Check the member number against your own records first.",
                                  fields: [{ key: "validUntil", label: "Valid until", type: "date", optional: true, value: m.validUntil?.slice(0, 10) }],
                                  confirm: "Confirm membership",
                                  done: "Member confirmed",
                                  action: (v) => send(`members/${m.id}`, { status: "VERIFIED", validUntil: v.validUntil || null }),
                                }),
                              )}
                            {m.status !== "REJECTED" && small("Refuse", () => refuse(`Refuse ${m.holderName}`, `members/${m.id}`, { status: "REJECTED" }))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </Rows>
                ) : (
                  <Empty title="No members yet">Clients who add your insurance appear here for you to confirm.</Empty>
                ),
              ],
              [
                "network",
                "Facilities",
                d.networks.length ? (
                  <Rows head={["Facility", "Accreditation", "Evidence", "Status", ""]}>
                    {d.networks.map((n) => (
                      <tr key={n.id}>
                        <td>
                          {n.facility.name}
                          <span className="block text-muted-foreground">{n.facility.state}</span>
                        </td>
                        <td>
                          {n.accreditationNumber}
                          {n.expiresAt && <span className="block text-muted-foreground">until {dateText(n.expiresAt)}</span>}
                        </td>
                        <td>{n.evidence}</td>
                        <td>
                          <Status value={n.status} />
                        </td>
                        <td>
                          <div className="flex justify-end gap-1">
                            {n.status !== "VERIFIED" && small("Confirm", () => ask(networkQuestion(n.facility.name, (v) => send(`networks/${n.id}`, v))))}
                            {n.status === "PENDING" && small("Refuse", () => run(() => send(`networks/${n.id}`, { status: "REJECTED" }), "Refused"))}
                            {n.status === "VERIFIED" && small("End", () => run(() => send(`networks/${n.id}`, { status: "ENDED" }), "Accreditation ended"))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </Rows>
                ) : (
                  <Empty title="No facilities yet">Facilities that say they are accredited with you appear here for you to confirm.</Empty>
                ),
              ],
              [
                "plans",
                "Plans",
                <div className="space-y-4">
                  <Button onClick={() => editPlan()}>
                    <Plus className="mr-2 h-4 w-4" />
                    Add a plan
                  </Button>
                  {d.plans.length > 0 && (
                    <Rows head={["Plan", "Covers", "Shown", ""]}>
                      {d.plans.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <span className="font-medium">{p.name}</span>
                            <span className="block text-muted-foreground">{p.description}</span>
                          </td>
                          <td>{p.coverage.join(", ")}</td>
                          <td>{p.active ? "Yes" : "No"}</td>
                          <td className="text-right">{small("Change", () => editPlan(p))}</td>
                        </tr>
                      ))}
                    </Rows>
                  )}
                </div>,
              ],
              ...applicationTabs(base, organisation, reload),
            ]}
          />
          {dialog}
        </>
      )}
    </Loaded>
  );
};

/* ---------------- merchants ---------------- */

interface ShopData {
  products: Product[];
  orders: Order[];
  owedKobo: number;
  settlements: Settlement[];
}

const Shop = ({ base, organisation, reload }: { base: string; organisation: Organisation; reload: () => Promise<void> }) => {
  const shop = useLoad<ShopData>(`${base}/shop`);
  const { ask, dialog } = useAsk();
  const { busy, run } = useAction();
  const edit = (p?: Product) =>
    ask({
      title: p ? "Change product" : "Add a product",
      description: "TakeHealth checks new products, and changes to their name, category or description, before they are shown.",
      fields: [
        { key: "name", label: "Name", value: p?.name },
        {
          key: "category",
          label: "Category",
          type: "choice",
          value: p?.category,
          options: [
            ["MEDICAL_EQUIPMENT", "Medical equipment"],
            ["WELLNESS", "Wellness product"],
          ],
        },
        { key: "description", label: "Description", type: "long", optional: true, value: p?.description ?? "" },
        { key: "price", label: "Price", type: "money", value: p ? String(p.priceKobo / 100) : "" },
        { key: "stock", label: "How many you have", type: "number", value: p ? String(p.stock) : "" },
      ],
      confirm: "Save",
      done: "Product saved",
      action: async (v) => {
        const body = { name: v.name, category: v.category, description: v.description || null, priceKobo: toKobo(v.price), stock: Number(v.stock) };
        await (p ? patch(`${base}/products/${p.id}`, body) : post(`${base}/products`, body));
        await shop.reload();
      },
    });
  const move = (o: Order, status: string, done: string) =>
    run(async () => {
      await post(`${base}/orders/${o.id}`, { status });
      await shop.reload();
    }, done);

  return (
    <Loaded state={shop}>
      {(s) => (
        <>
          <Workspace
            tabs={[
              [
                "orders",
                "Orders",
                s.orders.length ? (
                  <Rows head={["Order", "Items", "Deliver to", "Total", "Status", ""]}>
                    {s.orders.map((o) => (
                      <tr key={o.id}>
                        <td>
                          {o.reference}
                          <span className="block text-muted-foreground">{dateText(o.createdAt)}</span>
                        </td>
                        <td>{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</td>
                        <td>
                          {o.deliveryName}, {o.deliveryPhone}
                          <span className="block text-muted-foreground">{o.deliveryAddress}</span>
                        </td>
                        <td className="whitespace-nowrap">{naira(o.totalKobo)}</td>
                        <td>
                          <Status value={o.status} />
                        </td>
                        <td className="text-right">
                          {o.status === "PAID" && (
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => move(o, "SHIPPED", "Order marked as sent")}>
                              Mark sent
                            </Button>
                          )}
                          {o.status === "SHIPPED" && (
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => move(o, "DELIVERED", "Order marked as delivered")}>
                              Mark delivered
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </Rows>
                ) : (
                  <Empty title="No paid orders yet" />
                ),
              ],
              [
                "products",
                "Products",
                <div className="space-y-4">
                  <Button onClick={() => edit()}>
                    <Plus className="mr-2 h-4 w-4" />
                    Add a product
                  </Button>
                  {s.products.length > 0 && (
                    <Rows head={["Product", "Price", "In stock", "Status", ""]}>
                      {s.products.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <span className="font-medium">{p.name}</span>
                            {p.reviewNote && <span className="block text-destructive">{p.reviewNote}</span>}
                          </td>
                          <td className="whitespace-nowrap">{naira(p.priceKobo)}</td>
                          <td>{p.stock}</td>
                          <td>
                            <Status value={p.status!} />
                          </td>
                          <td className="whitespace-nowrap text-right">
                            <Button size="sm" variant="ghost" onClick={() => edit(p)}>
                              Change
                            </Button>
                            {["ACTIVE", "HIDDEN"].includes(p.status!) && (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() =>
                                  run(async () => {
                                    await patch(`${base}/products/${p.id}`, { hidden: p.status === "ACTIVE" });
                                    await shop.reload();
                                  })
                                }
                              >
                                {p.status === "ACTIVE" ? "Hide" : "Show"}
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </Rows>
                  )}
                </div>,
              ],
              [
                "money",
                "Money",
                <div className="space-y-6">
                  <Card>
                    <CardContent className="p-5">
                      <p className="text-sm text-muted-foreground">TakeHealth owes you</p>
                      <p className="text-3xl font-bold">{naira(s.owedKobo)}</p>
                    </CardContent>
                  </Card>
                  <Bank base={base} app={organisation} onChange={reload} />
                  <Settlements rows={s.settlements} />
                </div>,
              ],
              ...applicationTabs(base, organisation, reload),
            ]}
          />
          {dialog}
        </>
      )}
    </Loaded>
  );
};

export default OrganisationWorkspace;
