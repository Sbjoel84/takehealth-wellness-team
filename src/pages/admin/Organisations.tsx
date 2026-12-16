import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Decision, DocumentReview, History, type Reviewed } from "@/components/admin/Review";
import { Choice, Empty, Facts, Loaded, Pages, Rows, Status, Text, Title } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAsk } from "@/hooks/useAsk";
import { useAction, useLoad } from "@/hooks/useLoad";
import { dateText, naira, patch, post, query, STATES, words, type Meta, type Organisation, type Product } from "@/services/ecosystem";

const KINDS: [string, string][] = [
  ["HMO", "HMOs"],
  ["INSURER", "Health insurers"],
  ["MERCHANT", "Merchants"],
];

export const OrganisationList = () => {
  const [filter, setFilter] = useState({ kind: "", status: "", search: "", page: 1 });
  const list = useLoad<{ data: (Organisation & { submittedAt: string | null })[]; meta: Meta }>(`/api/admin/organisations${query(filter)}`);
  const set = (changes: Partial<typeof filter>) => setFilter({ ...filter, page: 1, ...changes });
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Title title="Insurers and merchants" subtitle="Applications from HMOs, insurers and sellers, and the products to check." />
      <Tabs defaultValue="organisations">
        <TabsList>
          <TabsTrigger value="organisations">Organisations</TabsTrigger>
          <TabsTrigger value="products">Products to check</TabsTrigger>
        </TabsList>
        <TabsContent value="organisations" className="space-y-4 pt-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Choice label="Kind" value={filter.kind} blank="All" options={KINDS} onChange={(kind) => set({ kind })} />
            <Choice
              label="Status"
              value={filter.status}
              blank="All"
              options={["SUBMITTED", "UNDER_REVIEW", "INFO_REQUESTED", "APPROVED", "SUSPENDED", "REJECTED", "DRAFT"].map((s) => [s, words(s)])}
              onChange={(status) => set({ status })}
            />
            <Text label="Name or reference" value={filter.search} onChange={(search) => set({ search })} />
          </div>
          <Loaded state={list}>
            {({ data, meta }) =>
              data.length ? (
                <>
                  <Rows head={["Name", "Kind", "State", "Sent", "Status"]}>
                    {data.map((o) => (
                      <tr key={o.id}>
                        <td>
                          <Link to={`/admin/organisations/${o.id}`} className="font-medium text-primary hover:underline">
                            {o.name}
                          </Link>
                          <span className="block text-muted-foreground">{o.reference}</span>
                        </td>
                        <td>{o.kind === "HMO" ? "HMO" : words(o.kind)}</td>
                        <td>{o.state}</td>
                        <td className="whitespace-nowrap">{o.submittedAt ? dateText(o.submittedAt) : "Not sent"}</td>
                        <td>
                          <Status value={o.status} />
                        </td>
                      </tr>
                    ))}
                  </Rows>
                  <Pages meta={meta} onPage={(page) => setFilter({ ...filter, page })} />
                </>
              ) : (
                <Empty title="Nothing here" />
              )
            }
          </Loaded>
        </TabsContent>
        <TabsContent value="products" className="pt-4">
          <Products />
        </TabsContent>
      </Tabs>
    </div>
  );
};

const Products = () => {
  const [page, setPage] = useState(1);
  const list = useLoad<{ data: Product[]; meta: Meta }>(`/api/admin/products?page=${page}`);
  const { ask, dialog } = useAsk();
  const { busy, run } = useAction();
  const decide = async (p: Product, body: object) => {
    await post(`/api/admin/products/${p.id}`, body);
    await list.reload();
  };
  return (
    <Loaded state={list}>
      {({ data, meta }) =>
        data.length ? (
          <div className="space-y-4">
            <Rows head={["Product", "Seller", "Price", ""]}>
              {data.map((p) => (
                <tr key={p.id}>
                  <td>
                    <span className="font-medium">{p.name}</span>
                    <span className="block text-muted-foreground">{words(p.category)}</span>
                    {p.description && <span className="block max-w-lg whitespace-pre-line">{p.description}</span>}
                  </td>
                  <td>{p.partner?.name}</td>
                  <td className="whitespace-nowrap">{naira(p.priceKobo)}</td>
                  <td>
                    <div className="flex justify-end gap-1">
                      <Button size="sm" disabled={busy} onClick={() => run(() => decide(p, { status: "ACTIVE" }), "Product approved")}>
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          ask({
                            title: `Reject ${p.name}`,
                            fields: [{ key: "note", label: "Reason, shown to the seller", type: "long" }],
                            confirm: "Reject",
                            danger: true,
                            done: "Product rejected",
                            action: ({ note }) => decide(p, { status: "REJECTED", note }),
                          })
                        }
                      >
                        Reject
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </Rows>
            <Pages meta={meta} onPage={setPage} />
            {dialog}
          </div>
        ) : (
          <Empty title="No products to check" />
        )
      }
    </Loaded>
  );
};

type Full = Organisation & Reviewed & { owner: { name: string; email: string } | null; agreementAcceptedAt: string | null };

export const OrganisationReview = () => {
  const { id } = useParams();
  const base = `/api/admin/organisations/${id}`;
  const organisation = useLoad<Full>(base);
  const { ask, dialog } = useAsk();
  const correct = (o: Full) =>
    ask({
      title: "Correct details",
      fields: [
        { key: "name", label: "Name", value: o.name },
        { key: "registrationNumber", label: "Registration number", value: o.registrationNumber ?? "", optional: true },
        { key: "contactName", label: "Contact person", value: o.contactName ?? "", optional: true },
        { key: "contactPhone", label: "Contact phone", value: o.contactPhone ?? "", optional: true },
        { key: "contactEmail", label: "Contact email", type: "email", value: o.contactEmail ?? "", optional: true },
        { key: "address", label: "Address", value: o.address ?? "", optional: true },
        { key: "state", label: "State", type: "choice", value: o.state ?? "", optional: true, options: STATES.map((s) => [s, s]) },
      ],
      confirm: "Save",
      done: "Details corrected",
      action: async (v) => {
        await patch(base, v);
        await organisation.reload();
      },
    });
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Link to="/admin/organisations" className="text-sm font-medium text-primary hover:underline">
        All insurers and merchants
      </Link>
      <Loaded state={organisation}>
        {(o) => (
          <>
            <Title
              title={o.name}
              subtitle={o.kind === "HMO" ? "HMO" : words(o.kind)}
              action={
                <Button variant="outline" onClick={() => correct(o)}>
                  Correct details
                </Button>
              }
            />
            <Decision base={base} app={o} reload={organisation.reload} />
            <Facts
              rows={[
                ["Registration number", o.registrationNumber],
                ["Contact", [o.contactName, o.contactPhone, o.contactEmail].filter(Boolean).join("\n")],
                ["Address", [o.address, o.state].filter(Boolean).join(", ")],
                ["Website", o.website],
                ["Account", o.owner && `${o.owner.name}\n${o.owner.email}`],
                ["Agreement accepted", o.agreementAcceptedAt && `Version ${o.agreementVersion}, ${dateText(o.agreementAcceptedAt)}`],
                ["About", o.description],
              ]}
            />
            <h2 className="font-serif text-xl font-semibold">Documents</h2>
            <DocumentReview app={o} reload={organisation.reload} />
            <h2 className="font-serif text-xl font-semibold">History</h2>
            <History entries={o.history} />
            {dialog}
          </>
        )}
      </Loaded>
    </div>
  );
};
