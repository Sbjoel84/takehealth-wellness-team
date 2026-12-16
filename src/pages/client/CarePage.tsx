import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Layout } from "@/components/layout/Layout";
import { Empty, Facts, Loaded, Note, Rows, Status, Title } from "@/components/ecosystem/common";
import { MoveDialog } from "@/components/ecosystem/SlotPicker";
import { SubscriptionPanel } from "@/components/ecosystem/Subscription";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAsk } from "@/hooks/useAsk";
import { useAction, useLoad } from "@/hooks/useLoad";
import {
  dateText,
  goToPayment,
  naira,
  post,
  put,
  remove,
  whenText,
  type Booking,
  type Insurer,
  type Order,
  type Payment,
} from "@/services/ecosystem";

const OPEN = ["PENDING", "CONFIRMED", "RESCHEDULED"];

const CarePage = () => {
  const [params, setParams] = useSearchParams();
  return (
    <Layout>
      <div className="container mx-auto max-w-5xl space-y-6 px-4 py-10 md:px-8">
        <Link to="/portal" className="text-sm font-medium text-primary hover:underline">
          My dashboard
        </Link>
        <Title title="Bookings and payments" subtitle="The same records you see in the TakeHealth app." />
        <Tabs value={params.get("tab") ?? "bookings"} onValueChange={(tab) => setParams({ tab }, { replace: true })}>
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="bookings">Bookings</TabsTrigger>
            <TabsTrigger value="payments">Payments</TabsTrigger>
            <TabsTrigger value="plan">My plan</TabsTrigger>
            <TabsTrigger value="insurance">Insurance</TabsTrigger>
            <TabsTrigger value="orders">Orders</TabsTrigger>
          </TabsList>
          <TabsContent value="bookings" className="pt-4">
            <Bookings />
          </TabsContent>
          <TabsContent value="payments" className="pt-4">
            <Payments />
          </TabsContent>
          <TabsContent value="plan" className="pt-4">
            <SubscriptionPanel base="/api/client" audience="CLIENT" />
          </TabsContent>
          <TabsContent value="insurance" className="pt-4">
            <Insurance />
          </TabsContent>
          <TabsContent value="orders" className="pt-4">
            <Orders />
          </TabsContent>
        </Tabs>
      </div>
    </Layout>
  );
};

const Bookings = () => {
  const bookings = useLoad<{ data: Booking[] }>("/api/client/bookings");
  const { ask, dialog } = useAsk();
  const { busy, run } = useAction();
  const [moving, setMoving] = useState<Booking | null>(null);

  const cancel = (b: Booking) =>
    ask({
      title: "Cancel this booking?",
      description:
        b.paymentStatus === "PAID" && b.paymentMethod === "PLATFORM"
          ? "You paid through TakeHealth, so our team will review your refund."
          : undefined,
      fields: [{ key: "reason", label: "Reason", type: "long", optional: true }],
      confirm: "Cancel booking",
      danger: true,
      done: "Booking cancelled",
      action: async ({ reason }) => {
        await post(`/api/client/bookings/${b.id}/cancel`, { reason });
        await bookings.reload();
      },
    });

  return (
    <Loaded state={bookings}>
      {({ data }) => (
        <div className="space-y-4">
          {!data.length && (
            <Empty title="No bookings yet">
              <Button asChild className="mt-2">
                <Link to="/facilities">Find a facility</Link>
              </Button>
            </Empty>
          )}
          {data.map((b) => {
            const open = OPEN.includes(b.status) && new Date(b.scheduledAt) > new Date();
            const unpaid = open && b.paymentMethod === "PLATFORM" && b.paymentStatus === "UNPAID";
            return (
              <Card key={b.id}>
                <CardContent className="flex flex-wrap items-start justify-between gap-4 p-5">
                  <div className="space-y-1">
                    <p className="font-medium">{b.facilityService?.name ?? "Visit"}</p>
                    <p className="text-sm">
                      {b.facility ? (
                        <Link to={`/facilities/${b.facility.id}`} className="text-primary hover:underline">
                          {b.facility.name}
                        </Link>
                      ) : null}
                    </p>
                    <p className="text-sm text-muted-foreground">{whenText(b.scheduledAt)}</p>
                    <p className="text-sm text-muted-foreground">
                      {naira(b.priceKobo)}, {b.paymentMethod === "PLATFORM" ? "through TakeHealth" : "at the facility"}
                      {b.paymentStatus && `: ${b.checkingPayment ? "checking your payment" : b.paymentStatus.toLowerCase().replace(/_/g, " ")}`}
                    </p>
                    {b.cancelReason && <p className="text-sm text-destructive">{b.cancelReason}</p>}
                  </div>
                  <div className="flex flex-col items-end gap-3">
                    <Status value={b.status} />
                    {open && (
                      <div className="flex flex-wrap justify-end gap-2">
                        {unpaid && (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              run(async () => {
                                if (!goToPayment(await post<Payment>(`/api/client/bookings/${b.id}/pay`))) await bookings.reload();
                              })
                            }
                          >
                            {b.checkingPayment ? "See payment" : `Pay ${naira(b.priceKobo)}`}
                          </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={() => setMoving(b)}>
                          Change time
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => cancel(b)}>
                          Cancel
                        </Button>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
          {moving?.facility && (
            <MoveDialog
              facilityId={moving.facility.id}
              serviceId={moving.facilityService?.id}
              onClose={() => setMoving(null)}
              onMove={async (scheduledAt) => {
                await post(`/api/client/bookings/${moving.id}/reschedule`, { scheduledAt });
                await bookings.reload();
              }}
            />
          )}
          {dialog}
        </div>
      )}
    </Loaded>
  );
};

const Payments = () => {
  const payments = useLoad<{ data: Payment[] }>("/api/client/payments");
  return (
    <Loaded state={payments}>
      {({ data }) =>
        !data.length ? (
          <Empty title="No payments yet" />
        ) : (
          <Rows head={["Date", "For", "Amount", "Status", ""]}>
            {data.map((p) => (
              <tr key={p.reference}>
                <td className="whitespace-nowrap">{dateText(p.paidAt ?? p.createdAt)}</td>
                <td>{p.description}</td>
                <td className="whitespace-nowrap">{naira(p.amountKobo)}</td>
                <td>
                  <Status value={p.status} />
                </td>
                <td>
                  <Link to={`/portal/payments/${p.reference}`} className="font-medium text-primary hover:underline">
                    {p.receiptNumber ? "Receipt" : "Invoice"}
                  </Link>
                </td>
              </tr>
            ))}
          </Rows>
        )
      }
    </Loaded>
  );
};

interface MyInsurance {
  id: string;
  memberNumber: string;
  holderName: string;
  validUntil: string | null;
  status: string;
  reviewNote: string | null;
  partner: { id: string; name: string };
  plan: { id: string; name: string } | null;
  eligibility: { id: string; service: string; status: string; note: string | null; facility: { name: string } }[];
  claims: { id: string; reference: string; amountKobo: number; approvedKobo: number | null; status: string; facility: { name: string } }[];
}

const Insurance = () => {
  const mine = useLoad<{ data: MyInsurance[] }>("/api/client/insurance");
  const insurers = useLoad<{ data: Insurer[] }>("/api/directory/insurers");
  const bookings = useLoad<{ data: Booking[] }>("/api/client/bookings");
  const { ask, dialog } = useAsk();
  const list = insurers.data?.data ?? [];

  const add = (insurer: Insurer, current?: MyInsurance) =>
    ask({
      title: `${current ? "Change" : "Add"} your ${insurer.name} insurance`,
      description: "The insurer checks these details before they count.",
      fields: [
        { key: "memberNumber", label: "Member number", value: current?.memberNumber },
        { key: "holderName", label: "Name on the policy", value: current?.holderName },
        ...(insurer.plans.length
          ? [
              {
                key: "planId",
                label: "Plan",
                type: "choice" as const,
                blank: "I'm not sure",
                optional: true,
                value: current?.plan?.id,
                options: insurer.plans.map((p) => [p.id, p.name] as [string, string]),
              },
            ]
          : []),
        { key: "validUntil", label: "Valid until", type: "date", optional: true, value: current?.validUntil?.slice(0, 10) },
      ],
      confirm: "Save",
      done: "Sent to the insurer to confirm",
      action: async (v) => {
        await put("/api/client/insurance", { partnerId: insurer.id, ...v, planId: v.planId || null, validUntil: v.validUntil || null });
        await mine.reload();
      },
    });

  // Cover is asked about for places the client already goes to.
  const places = [...new Map((bookings.data?.data ?? []).flatMap((b) => (b.facility ? [[b.facility.id, b.facility.name] as [string, string]] : [])))];
  const check = (i: MyInsurance) =>
    ask({
      title: `Ask ${i.partner.name} about cover`,
      description: places.length ? "The insurer answers here." : "Book a visit first, then ask whether it is covered.",
      fields: places.length
        ? [
            { key: "facilityId", label: "Facility", type: "choice", options: places },
            { key: "service", label: "Service" },
          ]
        : [],
      confirm: places.length ? "Ask" : "OK",
      done: places.length ? "Question sent" : undefined,
      action: async (v) => {
        if (!places.length) return;
        await post(`/api/client/insurance/${i.id}/eligibility`, v);
        await mine.reload();
      },
    });

  return (
    <Loaded state={mine}>
      {({ data }) => (
        <div className="space-y-6">
          {data.map((i) => (
            <Card key={i.id}>
              <CardContent className="space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-serif text-lg font-semibold">{i.partner.name}</p>
                  <Status value={i.status} />
                </div>
                <Facts
                  rows={[
                    ["Member number", i.memberNumber],
                    ["Name on the policy", i.holderName],
                    ["Plan", i.plan?.name],
                    ["Valid until", i.validUntil && dateText(i.validUntil)],
                  ]}
                />
                {i.reviewNote && <Note>{i.reviewNote}</Note>}
                {i.eligibility.map((e) => (
                  <p key={e.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <Status value={e.status} /> {e.service} at {e.facility.name}
                    {e.note && <span className="text-muted-foreground">{e.note}</span>}
                  </p>
                ))}
                {i.claims.map((c) => (
                  <p key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <Status value={c.status} /> Claim {c.reference}, {c.facility.name}: {naira(c.approvedKobo ?? c.amountKobo)}
                  </p>
                ))}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => check(i)}>
                    Ask about cover
                  </Button>
                  {list.some((x) => x.id === i.partner.id) && (
                    <Button size="sm" variant="outline" onClick={() => add(list.find((x) => x.id === i.partner.id)!, i)}>
                      Change
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      ask({
                        title: `Remove your ${i.partner.name} insurance?`,
                        confirm: "Remove",
                        danger: true,
                        done: "Insurance removed",
                        action: async () => {
                          await remove(`/api/client/insurance/${i.id}`);
                          await mine.reload();
                        },
                      })
                    }
                  >
                    Remove
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
          <div>
            <h2 className="mb-3 font-serif text-lg font-semibold">Add your insurance</h2>
            <Loaded state={insurers}>
              {() =>
                list.length ? (
                  <div className="flex flex-wrap gap-2">
                    {list
                      .filter((x) => !data.some((i) => i.partner.id === x.id))
                      .map((x) => (
                        <Button key={x.id} variant="outline" onClick={() => add(x)}>
                          {x.name}
                        </Button>
                      ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">No insurers have joined TakeHealth yet.</p>
                )
              }
            </Loaded>
          </div>
          {dialog}
        </div>
      )}
    </Loaded>
  );
};

const Orders = () => {
  const orders = useLoad<{ data: Order[] }>("/api/client/orders");
  const { busy, run } = useAction();
  return (
    <Loaded state={orders}>
      {({ data }) => (
        <div className="space-y-4">
          {!data.length && (
            <Empty title="No orders yet">
              <Button asChild className="mt-2">
                <Link to="/marketplace">See products</Link>
              </Button>
            </Empty>
          )}
          {data.map((o) => (
            <Card key={o.id}>
              <CardContent className="flex flex-wrap items-start justify-between gap-4 p-5 text-sm">
                <div className="space-y-1">
                  <p className="text-base font-medium">{o.partner?.name}</p>
                  {o.items.map((i) => (
                    <p key={i.id}>
                      {i.quantity} × {i.name}
                    </p>
                  ))}
                  <p className="text-muted-foreground">
                    {o.reference}, {dateText(o.createdAt)}
                  </p>
                  <p className="text-muted-foreground">To {o.deliveryAddress}</p>
                </div>
                <div className="flex flex-col items-end gap-3">
                  <Status value={o.status} />
                  <p className="font-medium">{naira(o.totalKobo)}</p>
                  {o.status === "PENDING_PAYMENT" && (
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            if (!goToPayment(await post<Payment>(`/api/client/orders/${o.id}/pay`))) await orders.reload();
                          })
                        }
                      >
                        {o.checkingPayment ? "See payment" : "Pay"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await post(`/api/client/orders/${o.id}/cancel`);
                            await orders.reload();
                          }, "Order cancelled")
                        }
                      >
                        Cancel
                      </Button>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </Loaded>
  );
};

export default CarePage;
