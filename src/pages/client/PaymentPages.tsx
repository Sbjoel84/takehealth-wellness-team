import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { CheckCircle2, Clock, Copy, Printer, Upload, XCircle } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { ErrorNote, Facts, Loaded, Loading, Note, Status } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAction, useLoad } from "@/hooks/useLoad";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { FILE_ACCEPT, fileProblem, fileToBase64 } from "@/lib/files";
import { dateText, errorText, goToPayment, naira, post, returnPath, whenText, words, type Payment } from "@/services/ecosystem";

const PAID = ["SUCCESS", "PARTIALLY_REFUNDED", "REFUNDED"];

/** Where the payment provider sends people back to. The server asks the provider; this page only shows its answer. */
export const PaymentReturn = () => {
  const [params] = useSearchParams();
  const reference = params.get("ref") ?? "";
  const fromApp = params.get("app") === "1";
  const { isAuthenticated, isLoading } = useAuth();
  const [payment, setPayment] = useState<Payment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (fromApp || isLoading || !isAuthenticated || !reference) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    post<Payment>(`/api/client/payments/${encodeURIComponent(reference)}/verify`)
      .then((p) => {
        if (gone) return;
        setPayment(p);
        setError(null);
        // Banks can take a little while. Ask a few more times before leaving it to the person.
        if (p.status === "PENDING" && tries < 4) timer = setTimeout(() => setTries((t) => t + 1), 4000);
      })
      .catch((err) => !gone && setError(errorText(err)));
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [fromApp, isLoading, isAuthenticated, reference, tries]);

  const paid = payment && PAID.includes(payment.status);
  const pending = payment?.status === "PENDING";
  const body = fromApp
    ? {
        icon: <Clock className="h-12 w-12 text-primary" />,
        title: "Go back to the TakeHealth app",
        text: "The app checks your payment and shows your receipt.",
        action: (
          <Button asChild>
            <a href={`takehealth://payment/${encodeURIComponent(reference)}`}>Open the app</a>
          </Button>
        ),
      }
    : !isLoading && !isAuthenticated
      ? {
          icon: <Clock className="h-12 w-12 text-primary" />,
          title: "Sign in to see your payment",
          text: "If you paid, your payment is safe. Sign in with the account you paid from.",
          action: (
            <Button asChild>
              <Link to="/login" state={{ from: { pathname: `/portal/payments/${reference}` } }}>
                Sign in
              </Link>
            </Button>
          ),
        }
      : error || (payment && !paid && !pending)
        ? {
            icon: <XCircle className="h-12 w-12 text-destructive" />,
            title: error ? "We couldn't check this payment" : "This payment didn't go through",
            text: error ?? "Nothing was confirmed. You can try paying again. If money left your account, contact us with the reference below.",
            action: error ? <Button onClick={() => setTries((t) => t + 1)}>Check again</Button> : null,
          }
        : paid
          ? {
              icon: <CheckCircle2 className="h-12 w-12 text-green-700" />,
              title: "Payment confirmed",
              text: `${naira(payment.amountKobo)} for ${payment.description}.`,
              action: (
                <Button asChild>
                  <Link to={`/portal/payments/${payment.reference}`}>See your receipt</Link>
                </Button>
              ),
            }
          : pending && tries >= 4
            ? {
                icon: <Clock className="h-12 w-12 text-primary" />,
                title: "Not confirmed yet",
                text: "Some banks take longer. We'll update this by itself, so please don't pay twice.",
                action: <Button onClick={() => setTries((t) => t + 1)}>Check again</Button>,
              }
            : null;

  return (
    <Layout>
      <div className="container mx-auto max-w-lg px-4 py-20">
        <Card>
          <CardContent className="flex flex-col items-center gap-4 p-8 text-center" aria-live="polite">
            {body ? (
              <>
                {body.icon}
                <h1 className="font-serif text-2xl font-bold">{body.title}</h1>
                <p className="text-muted-foreground">{body.text}</p>
                <p className="text-sm text-muted-foreground">Reference: {reference}</p>
                {body.action}
                {!fromApp && isAuthenticated && (
                  <Link to={returnPath()} className="text-sm font-medium text-primary hover:underline">
                    Go back to where you were
                  </Link>
                )}
              </>
            ) : (
              <>
                <h1 className="font-serif text-2xl font-bold">Checking your payment</h1>
                <Loading />
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </Layout>
  );
};

type FullPayment = Payment & {
  payer: { name: string; email: string };
  refunds: { amountKobo: number; status: string; createdAt: string }[];
};

/** One detail to type into a banking app, with a button that copies it. */
const CopyRow = ({ label, value, copy = value }: { label: string; value: string; copy?: string }) => {
  const { toast } = useToast();
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0">
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="break-words text-lg font-semibold">{value}</dd>
      </div>
      <Button
        variant="outline"
        size="sm"
        aria-label={`Copy ${label.toLowerCase()}`}
        onClick={() =>
          navigator.clipboard.writeText(copy).then(
            () => toast({ title: `${label} copied` }),
            () => toast({ title: "Couldn't copy. Please type it instead.", variant: "destructive" }),
          )
        }
      >
        <Copy className="mr-2 h-4 w-4" />
        Copy
      </Button>
    </div>
  );
};

/** TakeHealth's account, and where to send the receipt. A person at TakeHealth confirms the money. */
const BankTransfer = ({ payment: p, reload }: { payment: Payment; reload: () => Promise<void> }) => {
  const t = p.transfer!;
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, run } = useAction();
  const waiting = p.status === "PENDING" && !!t.proofSentAt;
  const wrongAmount = p.status === "MISMATCH";

  const send = (file: File) => {
    const wrong = fileProblem(file);
    setProblem(wrong);
    if (wrong) return;
    void run(async () => {
      await post(`/api/client/payments/${encodeURIComponent(p.reference)}/receipt`, {
        fileName: file.name,
        mimeType: file.type,
        data: await fileToBase64(file),
      });
      await reload();
    }, "Receipt sent");
  };

  return (
    <section className="space-y-4 rounded-lg border border-primary/30 p-5 print:hidden" aria-labelledby="transfer-title">
      <h2 id="transfer-title" className="font-serif text-xl font-semibold">
        {waiting ? "We're checking your payment" : wrongAmount ? "The amount didn't match" : "Pay by bank transfer"}
      </h2>
      {waiting ? (
        <p className="text-muted-foreground">
          We got your receipt on {whenText(t.proofSentAt!)}. We'll confirm it once the money reaches our account, so please don't pay again.
        </p>
      ) : wrongAmount ? (
        <p className="text-muted-foreground">
          The money we received isn't the price of this payment. Please contact us with the reference {p.reference}, and we'll put it right.
        </p>
      ) : (
        <>
          {t.declinedBecause && <ErrorNote>We couldn't confirm your payment: {t.declinedBecause}</ErrorNote>}
          <p className="text-muted-foreground">Transfer the exact amount to this account, then send us your receipt.</p>
          <dl className="divide-y">
            <CopyRow label="Amount" value={naira(p.amountKobo)} copy={String(p.amountKobo / 100)} />
            <CopyRow label="Account number" value={t.accountNumber} />
            <div className="py-2">
              <dt className="text-sm text-muted-foreground">Bank</dt>
              <dd className="text-lg font-semibold">{t.bankName}</dd>
            </div>
            <div className="py-2">
              <dt className="text-sm text-muted-foreground">Account name</dt>
              <dd className="text-lg font-semibold">{t.accountName}</dd>
            </div>
            <CopyRow label="Reference" value={p.reference} />
          </dl>
          <p className="text-sm text-muted-foreground">Put the reference in the transfer's description or narration, so we can find your payment.</p>
          {p.purpose === "APPOINTMENT" && (
            <Note>We hold your time for a short while only. Send the receipt as soon as you've paid, so nobody else can take it.</Note>
          )}
        </>
      )}
      {!wrongAmount && (
        <div className="space-y-2">
          <input
            ref={input}
            type="file"
            accept={FILE_ACCEPT}
            className="hidden"
            aria-label="Receipt"
            onChange={(e) => {
              const file = e.target.files?.[0];
              // So that choosing the same file again still counts.
              e.target.value = "";
              if (file) send(file);
            }}
          />
          <Button variant={waiting ? "outline" : "default"} disabled={busy} onClick={() => input.current?.click()}>
            <Upload className="mr-2 h-4 w-4" />
            {busy ? "Sending…" : waiting ? "Send a different receipt" : "I've paid, send my receipt"}
          </Button>
          <p className="text-sm text-muted-foreground">JPG, PNG, WEBP or PDF, up to 5 MB.</p>
          {problem && <ErrorNote>{problem}</ErrorNote>}
        </div>
      )}
    </section>
  );
};

/** A receipt once paid, an invoice until then. */
export const PaymentDetail = () => {
  const { reference } = useParams();
  const path = `/api/client/payments/${encodeURIComponent(reference ?? "")}`;
  const payment = useLoad<FullPayment>(path);
  const { busy, run } = useAction();
  return (
    <Layout>
      <div className="container mx-auto max-w-2xl space-y-6 px-4 py-10 print:py-0">
        <Link to="/portal/care?tab=payments" className="text-sm font-medium text-primary hover:underline print:hidden">
          All payments
        </Link>
        <Loaded state={payment}>
          {(p) => (
            <Card>
              <CardContent className="space-y-6 p-8">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h1 className="font-serif text-2xl font-bold">{p.receiptNumber ? "Receipt" : "Invoice"}</h1>
                    <p className="text-sm text-muted-foreground">{p.receiptNumber ?? p.reference}</p>
                  </div>
                  <Status value={p.status} />
                </div>
                {p.transfer && <BankTransfer payment={p} reload={payment.reload} />}
                <Facts
                  rows={[
                    ["Paid by", `${p.payer.name}\n${p.payer.email}`],
                    ["Paid to", p.seller ? [p.seller.name, p.seller.address].filter(Boolean).join("\n") : "TakeHealth"],
                    ["For", p.description],
                    ["Date", whenText(p.paidAt ?? p.createdAt)],
                    ["How", p.byTransfer ? "Bank transfer to TakeHealth" : { PLATFORM: "Online, through TakeHealth", DIRECT: "At the facility", FREE: "Nothing to pay" }[p.method]],
                    ["Payment reference", p.reference],
                  ]}
                />
                <dl className="space-y-2 border-t pt-4 text-sm">
                  {p.discountKobo > 0 && (
                    <div className="flex justify-between">
                      <dt>Discount given</dt>
                      <dd>{naira(p.discountKobo)}</dd>
                    </div>
                  )}
                  <div className="flex justify-between text-lg font-bold">
                    <dt>{p.receiptNumber ? "Paid" : "To pay"}</dt>
                    <dd>{naira(p.amountKobo)}</dd>
                  </div>
                  {p.refunds.map((r) => (
                    <div key={r.createdAt} className="flex justify-between">
                      <dt>
                        Refund, {dateText(r.createdAt)} ({words(r.status).toLowerCase()})
                      </dt>
                      <dd>−{naira(r.amountKobo)}</dd>
                    </div>
                  ))}
                </dl>
                <div className="flex flex-wrap gap-2 print:hidden">
                  <Button variant="outline" onClick={() => window.print()}>
                    <Printer className="mr-2 h-4 w-4" />
                    Print or save as PDF
                  </Button>
                  {p.status === "PENDING" && (!p.transfer || p.transfer.proofSentAt) && (
                    <>
                      {p.checkoutUrl && <Button onClick={() => goToPayment(p)}>Pay now</Button>}
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await post(`${path}/verify`);
                            await payment.reload();
                          })
                        }
                      >
                        {p.transfer ? "Check again" : "I've paid, check again"}
                      </Button>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </Loaded>
      </div>
    </Layout>
  );
};
