import { useEffect, useId, useState, type ReactNode } from "react";
import { AlertCircle, ChevronLeft, ChevronRight, Inbox, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { words, type Meta } from "@/services/ecosystem";
import { PasswordInput } from "@/components/ui/password-input";

const GOOD = "bg-green-100 text-green-800 hover:bg-green-100";
const WAIT = "bg-yellow-100 text-yellow-800 hover:bg-yellow-100";
const BAD = "bg-red-100 text-red-800 hover:bg-red-100";
const INFO = "bg-blue-100 text-blue-800 hover:bg-blue-100";
const COLOURS: Record<string, string> = {
  APPROVED: GOOD, VERIFIED: GOOD, ACTIVE: GOOD, SUCCESS: GOOD, PAID: GOOD, CONFIRMED: GOOD, COMPLETED: GOOD,
  ELIGIBLE: GOOD, DELIVERED: GOOD, ANSWERED: GOOD, PROCESSED: GOOD,
  SUBMITTED: WAIT, PENDING: WAIT, UNDER_REVIEW: WAIT, INFO_REQUESTED: WAIT, GRACE: WAIT, UNPAID: WAIT,
  UNVERIFIED: WAIT, PENDING_REVIEW: WAIT, PENDING_PAYMENT: WAIT, IN_REVIEW: WAIT, PARTIALLY_REFUNDED: WAIT,
  REJECTED: BAD, SUSPENDED: BAD, EXPIRED: BAD, FAILED: BAD, CANCELLED: BAD, NO_SHOW: BAD, MISMATCH: BAD,
  REVERSED: BAD, NOT_ELIGIBLE: BAD,
  SHIPPED: INFO, RESCHEDULED: INFO, REFUNDED: INFO,
};
const LABELS: Record<string, string> = {
  INFO_REQUESTED: "More information needed",
  GRACE: "Payment due",
  NO_SHOW: "Missed",
  MISMATCH: "Wrong amount",
  SUCCESS: "Paid",
  UNVERIFIED: "Waiting for the insurer",
  MISSING: "Not added",
  ANSWERED: "Added",
  PENDING_REVIEW: "Being checked",
};

export const Status = ({ value }: { value: string }) => (
  <Badge variant="secondary" className={`whitespace-nowrap ${COLOURS[value] ?? ""}`}>
    {LABELS[value] ?? words(value)}
  </Badge>
);

export const ErrorNote = ({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) => (
  <Alert variant="destructive">
    <AlertCircle className="h-4 w-4" />
    <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
      <span>{children}</span>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      )}
    </AlertDescription>
  </Alert>
);

export const Note = ({ children }: { children: ReactNode }) => (
  <Alert>
    <AlertCircle className="h-4 w-4" />
    <AlertDescription>{children}</AlertDescription>
  </Alert>
);

export const Loading = () => {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 5_000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="flex flex-col items-center gap-3 py-16" role="status" aria-label="Loading">
      <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      {slow && <p className="text-sm text-muted-foreground">Still connecting. This can take up to a minute.</p>}
    </div>
  );
};

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-12 text-center">
    <Inbox className="h-8 w-8 text-muted-foreground" />
    <p className="font-medium">{title}</p>
    {children && <div className="max-w-md text-sm text-muted-foreground">{children}</div>}
  </div>
);

/** Shows loading, an error, or the content once there is some. */
export function Loaded<T>({
  state,
  children,
}: {
  state: { data: T | null; error: string | null; loading: boolean; reload: () => void };
  children: (data: T) => ReactNode;
}) {
  if (state.error) return <ErrorNote onRetry={state.reload}>{state.error}</ErrorNote>;
  if (state.data === null) return state.loading ? <Loading /> : null;
  return <>{children(state.data)}</>;
}

export function Text({
  label,
  value,
  onChange,
  hint,
  long,
  ...rest
}: {
  label: string;
  value: string | null | undefined;
  onChange: (value: string) => void;
  hint?: string;
  long?: boolean;
  type?: string;
  disabled?: boolean;
  placeholder?: string;
  required?: boolean;
  min?: string | number;
  max?: string | number;
  step?: string | number;
  autoComplete?: string;
  inputMode?: "numeric" | "decimal" | "tel";
}) {
  const id = useId();
  const shared = {
    id,
    value: value ?? "",
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
    "aria-describedby": hint ? `${id}-hint` : undefined,
  };
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {long ? <Textarea rows={4} {...shared} disabled={rest.disabled} placeholder={rest.placeholder} /> : rest.type === "password" ? <PasswordInput {...shared} {...rest} /> : <Input {...shared} {...rest} />}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

/** The browser's own select: works with any keyboard, phone or screen reader. */
export function Choice({
  label,
  value,
  onChange,
  options,
  blank,
  disabled,
  hideLabel,
}: {
  label: string;
  value: string | null | undefined;
  onChange: (value: string) => void;
  options: (string | [value: string, label: string])[];
  blank?: string;
  disabled?: boolean;
  hideLabel?: boolean;
}) {
  const id = useId();
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className={hideLabel ? "sr-only" : undefined}>
        {label}
      </Label>
      <select
        id={id}
        value={value ?? ""}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        {blank !== undefined && <option value="">{blank}</option>}
        {options.map((o) => {
          const [v, text] = typeof o === "string" ? [o, o] : o;
          return (
            <option key={v} value={v}>
              {text}
            </option>
          );
        })}
      </select>
    </div>
  );
}

export const Tick = ({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) => (
  <label className="flex cursor-pointer items-start gap-3 text-sm">
    <input
      type="checkbox"
      className="mt-0.5 h-4 w-4 accent-primary"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
    <span>{label}</span>
  </label>
);

export const Facts = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
    {rows.map(([label, value]) => (
      <div key={label}>
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="whitespace-pre-line break-words font-medium">{value || "Not given"}</dd>
      </div>
    ))}
  </dl>
);

export const Rows = ({ head, children }: { head: string[]; children: ReactNode }) => (
  <div className="overflow-x-auto rounded-lg border">
    <table className="w-full text-left text-sm [&_td]:px-4 [&_td]:py-3 [&_td]:align-top">
      <thead className="bg-muted/60 text-xs text-muted-foreground">
        <tr>
          {head.map((h, i) => (
            <th key={i} scope="col" className="px-4 py-2 font-medium">
              {h || <span className="sr-only">Actions</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y">{children}</tbody>
    </table>
  </div>
);

export const Pages = ({ meta, onPage }: { meta: Meta; onPage: (page: number) => void }) =>
  meta.totalPages <= 1 ? null : (
    <div className="flex items-center justify-center gap-4 pt-2 text-sm">
      <Button size="icon" variant="outline" aria-label="Previous page" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
        <ChevronLeft className="h-4 w-4" />
      </Button>
      Page {meta.page} of {meta.totalPages}
      <Button size="icon" variant="outline" aria-label="Next page" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)}>
        <ChevronRight className="h-4 w-4" />
      </Button>
    </div>
  );

export const Title = ({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) => (
  <div className="flex flex-wrap items-start justify-between gap-4">
    <div>
      <h1 className="font-serif text-2xl font-bold lg:text-3xl">{title}</h1>
      {subtitle && <div className="mt-1 text-muted-foreground">{subtitle}</div>}
    </div>
    {action}
  </div>
);
