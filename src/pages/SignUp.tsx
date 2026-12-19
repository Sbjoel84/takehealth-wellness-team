import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Briefcase, Building2, UserRound } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/services/api";
import { staffApi } from "@/services/fitdesk";
import { PasswordInput } from "@/components/ui/password-input";

const choice = "flex w-full items-start gap-4 rounded-xl border bg-card p-5 text-left transition-colors hover:border-primary";

const Body = ({ icon: Icon, title, note }: { icon: typeof UserRound; title: string; note: string }) => (
  <>
    <Icon className="mt-1 h-6 w-6 shrink-0 text-primary" />
    <span>
      <span className="block font-semibold">{title}</span>
      <span className="block text-sm text-muted-foreground">{note}</span>
    </span>
  </>
);

/** Asks for a staff login. It cannot sign in until a super admin approves it. */
function StaffForm({ onBack }: { onBack?: () => void }) {
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await staffApi.register(form);
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div role="status" className="space-y-4 text-center">
        <h2 className="font-serif text-2xl font-bold">Waiting for approval</h2>
        <p className="text-muted-foreground">Your account has been sent to an administrator. You can sign in with your email and password once they approve it.</p>
        <Button asChild><Link to="/fitdesk/login">Go to staff sign in</Link></Button>
      </div>
    );
  }

  const field = (key: keyof typeof form, label: string, type: string, autoComplete: string, minLength?: number) => (
    <div className="space-y-2">
      <Label htmlFor={key}>{label}</Label>
      {type === "password" ? <PasswordInput id={key} autoComplete={autoComplete} minLength={minLength} required value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /> : <Input type={type} id={key} autoComplete={autoComplete} minLength={minLength} required value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />}
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-5">
      {field("name", "Full name", "text", "name", 2)}
      {field("email", "Work email", "email", "email")}
      {field("password", "Password (12 or more characters)", "password", "new-password", 12)}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" size="lg" className="w-full" disabled={busy}>{busy ? "Sending…" : "Create staff account"}</Button>
      {onBack && <Button type="button" variant="ghost" className="w-full" onClick={onBack}>Back</Button>}
    </form>
  );
}

/** One place to create any kind of account. Each kind keeps its own checks. */
const SignUp = ({ staffOnly = false }: { staffOnly?: boolean }) => {
  const [params, setParams] = useSearchParams();
  const staff = staffOnly || params.get("as") === "staff";

  return (
    <Layout>
      <section className="mx-auto w-full max-w-md px-4 py-16">
        <h1 className="mb-2 text-center font-serif text-3xl font-bold">{staff ? "Staff account" : "Create an account"}</h1>
        <p className="mb-8 text-center text-muted-foreground">
          {staff ? "For people who work at TakeHealth." : "Choose the option that describes you."}
        </p>
        {staff ? <StaffForm onBack={staffOnly ? undefined : () => setParams({})} /> : (
          <div className="space-y-4">
            <Link to="/register" className={choice}>
              <Body icon={UserRound} title="New customer" note="Join as a client. Our team approves your registration before you can sign in." />
            </Link>
            <button type="button" className={choice} onClick={() => setParams({ as: "staff" })}>
              <Body icon={Briefcase} title="Staff" note="Coaches, reception and department staff. An administrator gives you access." />
            </button>
            <Link to="/partner" className={choice}>
              <Body icon={Building2} title="Business partner" note="Facilities, insurers and merchants." />
            </Link>
          </div>
        )}
        <p className="mt-8 text-center text-muted-foreground">
          Already have an account? <Link to={staff ? "/fitdesk/login" : "/login"} className="font-medium text-primary hover:underline">Sign in</Link>
        </p>
      </section>
    </Layout>
  );
};

export default SignUp;
