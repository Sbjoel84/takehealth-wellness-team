import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { DocumentReview, Decision, History, type Reviewed } from "@/components/admin/Review";
import { Choice, Empty, Facts, Loaded, Pages, Rows, Status, Text, Title } from "@/components/ecosystem/common";
import { DetailsForm, ListingForm } from "@/components/partner/FacilityForms";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { networkQuestion, useAsk } from "@/hooks/useAsk";
import { useAction, useLoad } from "@/hooks/useLoad";
import { dateText, naira, post, query, STATES, words, type Branch, type DirectoryMeta, type FacilityRecord, type Meta, type PublicService } from "@/services/ecosystem";

const STATUSES = ["SUBMITTED", "UNDER_REVIEW", "INFO_REQUESTED", "APPROVED", "SUSPENDED", "REJECTED", "DRAFT"];

interface Row {
  id: string;
  reference: string;
  name: string;
  category: string | null;
  type: string | null;
  city: string | null;
  state: string | null;
  status: string;
  listed: boolean;
  licenceValidUntil: string | null;
  submittedAt: string | null;
  parent: { id: string; name: string } | null;
  branches: number;
  documentsToCheck: number;
}

export const FacilityList = () => {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("search") ?? "");
  const value = (k: string) => params.get(k) ?? "";
  const set = (changes: Record<string, string>) =>
    setParams(Object.entries({ ...Object.fromEntries(params), page: "", ...changes }).filter(([, v]) => v));
  const meta = useLoad<DirectoryMeta>("/api/directory/meta");
  const list = useLoad<{ data: Row[]; meta: Meta; counts: Record<string, number> }>(`/api/admin/facilities${query(Object.fromEntries(params))}`);
  const special = value("newDocuments") ? "documents" : value("expiringDays") ? "expiring" : "";
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Title title="Facilities" subtitle="Applications, verification and every facility on TakeHealth." />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={!value("status") && !special ? "default" : "outline"} onClick={() => set({ status: "", newDocuments: "", expiringDays: "" })}>
          All
        </Button>
        {STATUSES.map((s) => (
          <Button key={s} size="sm" variant={value("status") === s ? "default" : "outline"} onClick={() => set({ status: s, newDocuments: "", expiringDays: "" })}>
            {s === "INFO_REQUESTED" ? "Waiting for applicant" : words(s)} ({list.data?.counts[s] ?? 0})
          </Button>
        ))}
        <Button size="sm" variant={special === "expiring" ? "default" : "outline"} onClick={() => set({ status: "", newDocuments: "", expiringDays: "60" })}>
          Licence expiring in 60 days
        </Button>
        <Button size="sm" variant={special === "documents" ? "default" : "outline"} onClick={() => set({ status: "", newDocuments: "true", expiringDays: "" })}>
          Renewals to check
        </Button>
      </div>
      <form
        className="grid items-end gap-4 sm:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          set({ search });
        }}
      >
        <Text label="Name, reference or email" value={search} onChange={setSearch} />
        <Choice label="Category" value={value("category")} blank="All" options={(meta.data?.categories ?? []).map((c) => [c.code, c.name])} onChange={(category) => set({ category })} />
        <Choice label="State" value={value("state")} blank="All" options={STATES} onChange={(state) => set({ state })} />
        <Button type="submit">Search</Button>
      </form>
      <Loaded state={list}>
        {({ data, meta: m }) =>
          data.length ? (
            <>
              <Rows head={["Facility", "Category", "Place", "Sent", "Licence until", "Status"]}>
                {data.map((f) => (
                  <tr key={f.id}>
                    <td>
                      <Link to={`/admin/facilities/${f.id}`} className="font-medium text-primary hover:underline">
                        {f.name}
                      </Link>
                      <span className="block text-muted-foreground">
                        {f.reference}
                        {f.parent && `, branch of ${f.parent.name}`}
                        {f.branches > 0 && `, ${f.branches} ${f.branches === 1 ? "branch" : "branches"}`}
                      </span>
                    </td>
                    <td>{f.category ?? "Not chosen"}</td>
                    <td>{[f.city, f.state].filter(Boolean).join(", ")}</td>
                    <td className="whitespace-nowrap">{f.submittedAt ? dateText(f.submittedAt) : "Not sent"}</td>
                    <td className="whitespace-nowrap">{f.licenceValidUntil ? dateText(f.licenceValidUntil) : ""}</td>
                    <td>
                      <Status value={f.status} />
                      {f.status === "APPROVED" && !f.listed && <span className="block text-destructive">Hidden: licence expired</span>}
                      {f.documentsToCheck > 0 && <span className="block text-muted-foreground">{f.documentsToCheck} to check</span>}
                    </td>
                  </tr>
                ))}
              </Rows>
              <Pages meta={m} onPage={(page) => set({ page: String(page) })} />
            </>
          ) : (
            <Empty title="Nothing here" />
          )
        }
      </Loaded>
    </div>
  );
};

interface Full extends FacilityRecord, Reviewed {
  staff: { id: string; isOwner: boolean; permissions: string[]; user: { name: string; email: string } }[];
  branches: Branch[];
  services: (PublicService & { active: boolean })[];
  networks: { id: string; status: string; accreditationNumber: string | null; evidence: string | null; expiresAt: string | null; partner: { name: string } }[];
  parent: { id: string; name: string } | null;
  agreementAcceptedAt: string | null;
  reference: string;
}

export const FacilityReview = () => {
  const { id } = useParams();
  const base = `/api/admin/facilities/${id}`;
  const facility = useLoad<Full>(base);
  const { ask, dialog } = useAsk();
  const { busy, run } = useAction();
  const network = async (networkId: string, body: object) => {
    await post(`/api/admin/networks/${networkId}`, body);
    await facility.reload();
  };
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Link to="/admin/facilities" className="text-sm font-medium text-primary hover:underline">
        All facilities
      </Link>
      <Loaded state={facility}>
        {(f) => (
          <div key={f.id} className="space-y-6">
            <Title
              title={f.name}
              subtitle={
                f.parent && (
                  <>
                    Branch of{" "}
                    <Link to={`/admin/facilities/${f.parent.id}`} className="text-primary hover:underline">
                      {f.parent.name}
                    </Link>
                  </>
                )
              }
              action={
                f.listed && (
                  <Button variant="outline" asChild>
                    <Link to={`/facilities/${f.id}`}>See the public page</Link>
                  </Button>
                )
              }
            />
            <Decision base={base} app={f} reload={facility.reload} />
            <Tabs defaultValue="documents">
              <TabsList className="h-auto flex-wrap justify-start">
                <TabsTrigger value="documents">Documents</TabsTrigger>
                <TabsTrigger value="details">Details</TabsTrigger>
                <TabsTrigger value="listing">Public listing</TabsTrigger>
                <TabsTrigger value="services">Services</TabsTrigger>
                <TabsTrigger value="insurance">Insurance</TabsTrigger>
                <TabsTrigger value="people">People and branches</TabsTrigger>
                <TabsTrigger value="history">History</TabsTrigger>
              </TabsList>
              <TabsContent value="documents" className="pt-4">
                <DocumentReview app={f} reload={facility.reload} />
              </TabsContent>
              <TabsContent value="details" className="pt-4">
                <DetailsForm base={base} facility={f} disabled={false} onSaved={facility.reload} />
              </TabsContent>
              <TabsContent value="listing" className="pt-4">
                <ListingForm base={base} facility={f} disabled={false} onSaved={facility.reload} />
              </TabsContent>
              <TabsContent value="services" className="pt-4">
                {f.services.length ? (
                  <Rows head={["Service", "Price", "Shown"]}>
                    {f.services.map((s) => (
                      <tr key={s.id}>
                        <td>
                          {s.name}
                          {s.description && <span className="block text-muted-foreground">{s.description}</span>}
                        </td>
                        <td>{naira(s.priceKobo)}</td>
                        <td>{s.active ? "Yes" : "No"}</td>
                      </tr>
                    ))}
                  </Rows>
                ) : (
                  <Empty title="No services yet" />
                )}
              </TabsContent>
              <TabsContent value="insurance" className="space-y-4 pt-4">
                {f.insuranceClaims.length > 0 && (
                  <p className="text-sm">
                    Written on the application, not checked: {f.insuranceClaims.map((c) => `${c.organisation} (${c.number || "no number"})`).join(", ")}
                  </p>
                )}
                {f.networks.length ? (
                  <Rows head={["Insurer", "Number", "Evidence", "Status", ""]}>
                    {f.networks.map((n) => (
                      <tr key={n.id}>
                        <td>{n.partner.name}</td>
                        <td>{n.accreditationNumber}</td>
                        <td>{n.evidence}</td>
                        <td>
                          <Status value={n.status} />
                        </td>
                        <td>
                          <div className="flex justify-end gap-1">
                            {n.status !== "VERIFIED" ? (
                              <>
                                <Button size="sm" onClick={() => ask(networkQuestion(f.name, (v) => network(n.id, v)))}>
                                  Confirm
                                </Button>
                                {n.status === "PENDING" && (
                                  <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => network(n.id, { status: "REJECTED" }), "Refused")}>
                                    Refuse
                                  </Button>
                                )}
                              </>
                            ) : (
                              <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => network(n.id, { status: "ENDED" }), "Accreditation ended")}>
                                End
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </Rows>
                ) : (
                  <Empty title="No accreditation sent to check" />
                )}
              </TabsContent>
              <TabsContent value="people" className="space-y-6 pt-4">
                <Facts
                  rows={[
                    ["Agreement accepted", f.agreementAcceptedAt && `Version ${f.agreementVersion}, ${dateText(f.agreementAcceptedAt)}`],
                    ["Bank account", f.bankAccountNumber && `${f.bankName}, ${f.bankAccountName}, ${f.bankAccountNumber}`],
                  ]}
                />
                <Rows head={["Person", "Access"]}>
                  {f.staff.map((s) => (
                    <tr key={s.id}>
                      <td>
                        {s.user.name}
                        <span className="block text-muted-foreground">{s.user.email}</span>
                      </td>
                      <td>{s.isOwner ? "Owner" : s.permissions.map(words).join(", ") || "Can only see the facility"}</td>
                    </tr>
                  ))}
                </Rows>
                {f.branches.length > 0 && (
                  <Rows head={["Branch", "Place", "Status"]}>
                    {f.branches.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <Link to={`/admin/facilities/${b.id}`} className="font-medium text-primary hover:underline">
                            {b.name}
                          </Link>
                        </td>
                        <td>{[b.city, b.state].filter(Boolean).join(", ")}</td>
                        <td>
                          <Status value={b.status} />
                        </td>
                      </tr>
                    ))}
                  </Rows>
                )}
              </TabsContent>
              <TabsContent value="history" className="pt-4">
                <History entries={f.history} />
              </TabsContent>
            </Tabs>
            {dialog}
          </div>
        )}
      </Loaded>
    </div>
  );
};
