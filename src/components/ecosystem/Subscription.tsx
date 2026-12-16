import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { Empty, ErrorNote, Facts, Loaded, Loading, Note, Status, Text } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAction, useLoad } from "@/hooks/useLoad";
import {
  CYCLES,
  dateText,
  errorText,
  goToPayment,
  naira,
  PER,
  post,
  type Cycle,
  type Payment,
  type Plan,
  type Quote,
  type Subscription,
} from "@/services/ecosystem";

const limitText = (e: Plan["entitlements"][number]) => (e.limit === null ? e.label : `${e.label}: ${e.limit}`);

/** Plans on sale, with one price period shown at a time. */
export const PlanCards = ({
  audience,
  currentId,
  action,
}: {
  audience: Plan["audience"];
  currentId?: string;
  action: (plan: Plan, cycle: Cycle) => ReactNode;
}) => {
  const plans = useLoad<{ data: Plan[] }>(`/api/directory/plans?audience=${audience}`);
  const [cycle, setCycle] = useState<Cycle>("MONTHLY");
  return (
    <Loaded state={plans}>
      {({ data }) =>
        data.some((p) => p.prices.length) ? (
          <div className="space-y-6">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Pay">
              {(Object.keys(CYCLES) as Cycle[]).map((c) => (
                <Button key={c} size="sm" aria-pressed={c === cycle} variant={c === cycle ? "default" : "outline"} onClick={() => setCycle(c)}>
                  {CYCLES[c]}
                </Button>
              ))}
            </div>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {data.map((plan) => {
                const price = plan.prices.find((p) => p.cycle === cycle);
                return (
                  <Card key={plan.id} className={`flex flex-col ${plan.id === currentId ? "border-primary" : ""}`}>
                    <CardHeader className="pb-3">
                      <CardTitle className="font-serif text-xl">{plan.name}</CardTitle>
                      {plan.description && <p className="text-sm text-muted-foreground">{plan.description}</p>}
                    </CardHeader>
                    <CardContent className="flex flex-1 flex-col gap-4">
                      <p>
                        {price ? (
                          <>
                            <span className="text-2xl font-bold">{naira(price.amountKobo)}</span>{" "}
                            <span className="text-sm text-muted-foreground">{PER[cycle]}</span>
                          </>
                        ) : (
                          <span className="text-sm text-muted-foreground">Not sold {CYCLES[cycle].toLowerCase()}</span>
                        )}
                      </p>
                      <ul className="space-y-2 text-sm">
                        {plan.entitlements
                          .filter((e) => e.limit !== 0)
                          .map((e) => (
                            <li key={e.key} className="flex gap-2">
                              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                              {limitText(e)}
                            </li>
                          ))}
                      </ul>
                      <div className="mt-auto pt-2">{price && action(plan, cycle)}</div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        ) : (
          <Empty title="Plans aren't on sale yet">TakeHealth hasn't set prices for these plans. Please check back soon.</Empty>
        )
      }
    </Loaded>
  );
};

/** The plan someone has, and changing it. `base` is the client's or the facility's API path. */
export const SubscriptionPanel = ({ base, audience }: { base: string; audience: Plan["audience"] }) => {
  const current = useLoad<{ subscription: Subscription | null }>(`${base}/subscription`);
  const { busy, run } = useAction();
  const [choice, setChoice] = useState<{ plan: Plan; cycle: Cycle } | null>(null);
  return (
    <Loaded state={current}>
      {({ subscription: s }) => (
        <div className="space-y-8">
          {s ? (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-lg">{s.plan.name} plan</CardTitle>
                <Status value={s.status} />
              </CardHeader>
              <CardContent className="space-y-4">
                <Facts
                  rows={[
                    ["Paid", CYCLES[s.cycle]],
                    [s.status === "GRACE" ? "Ended on" : "Paid until", dateText(s.currentPeriodEnd)],
                    ...(s.status === "GRACE" ? [["Benefits stop on", dateText(s.graceEndsAt)] as [string, string]] : []),
                    ...(s.nextPlan ? [["At the next renewal", `${s.nextPlan.name}, ${CYCLES[s.nextCycle ?? s.cycle].toLowerCase()}`] as [string, string]] : []),
                  ]}
                />
                {s.status === "GRACE" && <Note>Renew now to keep your benefits.</Note>}
                <p className="text-sm text-muted-foreground">
                  {s.cancelAtPeriodEnd
                    ? "This plan stops when the paid period ends. You won't get renewal reminders."
                    : "We remind you before the plan ends. Nothing is charged until you renew it yourself."}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setChoice({ plan: (s.nextPlan ? { ...s.plan, ...s.nextPlan } : s.plan) as Plan, cycle: s.nextCycle ?? s.cycle })}>
                    Renew
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await post(`${base}/subscription/cancel`, { cancel: !s.cancelAtPeriodEnd });
                        await current.reload();
                      })
                    }
                  >
                    {s.cancelAtPeriodEnd ? "Keep my plan" : "Stop at the end of the period"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Note>You have no plan right now. Choose one below.</Note>
          )}
          <PlanCards
            audience={audience}
            currentId={s?.plan.id}
            action={(plan, cycle) => (
              <Button className="w-full" variant={plan.id === s?.plan.id ? "outline" : "default"} onClick={() => setChoice({ plan, cycle })}>
                {!s ? "Choose" : plan.id === s.plan.id ? "Renew" : plan.rank > s.plan.rank ? "Upgrade" : "Switch"}
              </Button>
            )}
          />
          {choice && (
            <BuyDialog
              base={base}
              {...choice}
              onClose={() => setChoice(null)}
              onDone={() => {
                setChoice(null);
                void current.reload();
              }}
            />
          )}
        </div>
      )}
    </Loaded>
  );
};

const KIND: Record<Quote["kind"], string> = {
  NEW: "Starts as soon as payment is confirmed.",
  RENEWAL: "Adds another period after the one you have.",
  UPGRADE: "Starts as soon as payment is confirmed. What is left of your current plan is taken off the price.",
  CHANGE_AT_RENEWAL: "Your current plan runs until it ends. This one takes over when you next renew. Nothing to pay now.",
  KEEP: "You keep the plan you have. Nothing to pay now.",
};

const BuyDialog = ({
  base,
  plan,
  cycle,
  onClose,
  onDone,
}: {
  base: string;
  plan: Plan;
  cycle: Cycle;
  onClose: () => void;
  onDone: () => void;
}) => {
  const { busy, run } = useAction();
  const [code, setCode] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const body = { planId: plan.id, cycle, ...(code.trim() ? { discountCode: code.trim() } : {}) };

  const price = async () => {
    setError(null);
    try {
      setQuote(await post<Quote>(`${base}/subscription/quote`, body));
    } catch (err) {
      setQuote(null);
      setError(errorText(err));
    }
  };
  // Priced once on opening, then again whenever a code is applied.
  useEffect(() => {
    void price();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const buy = () =>
    run(async () => {
      const { payment } = await post<{ payment: Payment | null }>(`${base}/subscription`, body);
      if (!goToPayment(payment)) onDone();
    });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {plan.name}, {CYCLES[cycle].toLowerCase()}
          </DialogTitle>
          <DialogDescription>{quote ? KIND[quote.kind] : "Working out the price."}</DialogDescription>
        </DialogHeader>
        {error ? <ErrorNote>{error}</ErrorNote> : !quote && <Loading />}
        {quote && (
          <dl className="space-y-2 text-sm">
            {(
              [
                ["Price", naira(quote.priceKobo)],
                ...(quote.creditKobo ? [["Left on your current plan", `−${naira(quote.creditKobo)}`]] : []),
                ...(quote.discountKobo ? [["Discount", `−${naira(quote.discountKobo)}`]] : []),
                ["To pay now", naira(quote.totalKobo)],
                ["Runs", `${dateText(quote.startsAt)} to ${dateText(quote.endsAt)}`],
              ] as [string, string][]
            ).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Text label="Discount code" value={code} onChange={setCode} />
          </div>
          <Button variant="outline" onClick={price}>
            Apply
          </Button>
        </div>
        <DialogFooter>
          <Button disabled={busy || !quote} onClick={buy}>
            {busy ? "Working…" : quote?.totalKobo ? `Pay ${naira(quote.totalKobo)}` : "Confirm"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
