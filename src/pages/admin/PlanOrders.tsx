import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, Loader2, Receipt, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { ApiError } from "@/services/api";
import { planOrderService, type PlanOrder, type PlanOrderPage, type PlanOrderStatus } from "@/services/planOrderService";

const STATUSES: Record<PlanOrderStatus, { label: string; className: string }> = {
  PAYMENT_SUBMITTED: { label: "Check payment", className: "bg-yellow-100 text-yellow-800 hover:bg-yellow-100" },
  AWAITING_PAYMENT: { label: "Waiting for payment", className: "bg-blue-100 text-blue-800 hover:bg-blue-100" },
  ACTIVE: { label: "Active", className: "bg-green-100 text-green-800 hover:bg-green-100" },
  DECLINED: { label: "Payment declined", className: "bg-red-100 text-red-800 hover:bg-red-100" },
  CANCELLED: { label: "Cancelled", className: "bg-gray-100 text-gray-800 hover:bg-gray-100" },
};

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const naira = (amount: number) => `₦${amount.toLocaleString("en-NG")}`;
const planLabel = (o: PlanOrder) => `${o.planName}${o.optionName ? ` (${o.optionName})` : ""}`;
const problem = (err: unknown) =>
  err instanceof ApiError ? err.message : "That didn't work. Please try again.";

function ReviewDialog({ order, onClose, onDone }: { order: PlanOrder; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [notes, setNotes] = useState(order.adminNotes ?? "");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const approved = !!order.user.patient;

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      toast({ title: done });
      onDone();
    } catch (err) {
      setError(problem(err));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{order.serviceTitle}</DialogTitle>
          <DialogDescription>
            {planLabel(order)}, {naira(order.amount)}. {order.user.name} ({order.user.email})
          </DialogDescription>
        </DialogHeader>

        {!approved && (
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              This person isn't an approved client yet.{" "}
              <Link to="/admin/onboarding" className="font-medium underline">
                Review their registration
              </Link>{" "}
              before activating a plan.
            </AlertDescription>
          </Alert>
        )}
        {!order.receiptUploadedAt && (
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              No receipt uploaded. Only activate this plan if you have confirmed the payment another way.
            </AlertDescription>
          </Alert>
        )}

        <div className="space-y-2">
          <Label htmlFor="message">Message to the client (needed to decline)</Label>
          <Textarea
            id="message"
            placeholder="They see this in the app"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="notes">Internal notes (optional)</Label>
          <Textarea
            id="notes"
            placeholder="Only admins see this"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            disabled={busy || !message.trim()}
            onClick={() => run(() => planOrderService.decline(order.id, { notes, message }), "Payment declined")}
          >
            Decline payment
          </Button>
          <Button
            disabled={busy || !approved}
            onClick={() => run(() => planOrderService.activate(order.id, { notes }), "Plan activated")}
          >
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Activate plan
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const PlanOrders = () => {
  const { toast } = useToast();
  const [result, setResult] = useState<PlanOrderPage | null>(null);
  const [status, setStatus] = useState("PAYMENT_SUBMITTED");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<PlanOrder | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setResult(await planOrderService.list({ page, status: status === "all" ? undefined : status }));
    } catch (err) {
      setError(problem(err));
    } finally {
      setLoading(false);
    }
  }, [page, status]);

  useEffect(() => {
    load();
  }, [load]);

  const viewReceipt = async (order: PlanOrder) => {
    // Open the tab straight away so popup blockers allow it, then fill it in.
    const tab = window.open("", "_blank");
    try {
      const url = URL.createObjectURL(await planOrderService.receipt(order.id));
      if (tab) tab.location.href = url;
      else window.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      tab?.close();
      toast({ title: problem(err), variant: "destructive" });
    }
  };

  const orders = result?.data ?? [];
  const totalPages = result?.meta.totalPages ?? 1;

  return (
    <div className="space-y-6 p-6 lg:p-8">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-serif text-2xl font-bold lg:text-3xl">Plan orders</h1>
          <p className="mt-1 text-muted-foreground">
            Plans bought in the mobile app. Check the payment, then activate the plan.
          </p>
        </div>
        <Button variant="outline" size="icon" aria-label="Refresh" onClick={load} disabled={loading}>
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
        </Button>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-4 space-y-0">
          <div>
            <CardTitle>Orders</CardTitle>
            <CardDescription>{loading ? "Loading…" : `${result?.meta.total ?? 0} found`}</CardDescription>
          </div>
          <Select
            value={status}
            onValueChange={(value) => {
              setStatus(value);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-52" aria-label="Status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All orders</SelectItem>
              {Object.entries(STATUSES).map(([value, s]) => (
                <SelectItem key={value} value={value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardHeader>
        <CardContent className="space-y-4">
          {!loading && !error && orders.length === 0 && (
            <p className="py-8 text-center text-muted-foreground">No orders here.</p>
          )}
          {orders.map((order) => (
            <div
              key={order.id}
              className="flex flex-col justify-between gap-3 rounded-lg border p-4 md:flex-row md:items-center"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium">{order.serviceTitle}</p>
                  <Badge className={STATUSES[order.status].className}>{STATUSES[order.status].label}</Badge>
                </div>
                <p className="text-sm">
                  {planLabel(order)}, {naira(order.amount)}
                </p>
                <p className="break-words text-sm text-muted-foreground">
                  {order.user.name} ({order.user.email}), {dateTime(order.createdAt)}
                </p>
                {order.status === "DECLINED" && order.clientMessage && (
                  <p className="text-sm text-muted-foreground">You told them: {order.clientMessage}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {order.receiptUploadedAt && (
                  <Button variant="outline" size="sm" onClick={() => viewReceipt(order)}>
                    <Receipt className="mr-2 h-4 w-4" />
                    View receipt
                  </Button>
                )}
                {(order.status === "PAYMENT_SUBMITTED" || order.status === "AWAITING_PAYMENT") && (
                  <Button size="sm" onClick={() => setOpen(order)}>
                    Review
                  </Button>
                )}
              </div>
            </div>
          ))}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-4">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <span className="text-sm text-muted-foreground">
                Page {page} of {totalPages}
              </span>
              <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {open && (
        <ReviewDialog
          order={open}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            load();
          }}
        />
      )}
    </div>
  );
};

export default PlanOrders;
