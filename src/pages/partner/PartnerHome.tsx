import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Building2, HeartPulse, Plus, ShieldCheck, ShoppingBag } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { ErrorNote, Loaded, Note, Status, Text, Title } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAsk } from "@/hooks/useAsk";
import { useAuth } from "@/hooks/useAuth";
import { useLoad } from "@/hooks/useLoad";
import { errorText, post, words, type Organisation } from "@/services/ecosystem";

interface Row {
  id: string;
  reference: string;
  name: string;
  status: string;
  listed: boolean;
  parentId: string | null;
  isOwner: boolean;
}

const PartnerHome = () => {
  const { isAuthenticated, isAdmin, isLoading } = useAuth();
  return (
    <Layout>
      <div className="container mx-auto max-w-5xl space-y-8 px-4 py-10 md:px-8">
        <Title
          title="TakeHealth for facilities and partners"
          subtitle="Register, send your documents, and manage everything in one place once you are approved."
        />
        {isLoading ? null : !isAuthenticated ? <Welcome /> : isAdmin ? (
          <Note>
            You are signed in as TakeHealth staff. Review applications in the{" "}
            <Link to="/admin/facilities" className="font-medium text-primary hover:underline">
              admin area
            </Link>
            .
          </Note>
        ) : (
          <Mine />
        )}
      </div>
    </Layout>
  );
};

const Welcome = () => {
  const { login } = useAuth();
  const location = useLocation();
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post("/api/partner/account", form);
      await login({ email: form.email, password: form.password });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-8 md:grid-cols-2">
      <div className="space-y-5">
        {[
          { icon: HeartPulse, title: "Health and wellness facilities", text: "Be found by location and service, take bookings, and get paid at the visit or online." },
          { icon: ShieldCheck, title: "Insurers and HMOs", text: "Publish plans, confirm members and manage your provider network and claims." },
          { icon: ShoppingBag, title: "Medical and wellness merchants", text: "List equipment and wellness products and manage orders." },
        ].map(({ icon: Icon, title, text }) => (
          <div key={title} className="flex gap-4">
            <Icon className="h-6 w-6 shrink-0 text-primary" />
            <div>
              <p className="font-medium">{title}</p>
              <p className="text-sm text-muted-foreground">{text}</p>
            </div>
          </div>
        ))}
        <p className="text-sm text-muted-foreground">TakeHealth checks every registration and licence before anything becomes public.</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Create your account</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            <Text label="Your name" autoComplete="name" value={form.name} onChange={(name) => setForm({ ...form, name })} />
            <Text label="Work email" type="email" autoComplete="email" value={form.email} onChange={(email) => setForm({ ...form, email })} />
            <Text
              label="Password"
              type="password"
              autoComplete="new-password"
              hint="At least 8 characters"
              value={form.password}
              onChange={(password) => setForm({ ...form, password })}
            />
            {error && <ErrorNote>{error}</ErrorNote>}
            <Button type="submit" className="w-full" disabled={busy || !form.name.trim() || !form.email.trim() || form.password.length < 8}>
              {busy ? "Creating…" : "Create account"}
            </Button>
            <p className="text-center text-sm text-muted-foreground">
              Have a TakeHealth account?{" "}
              <Link to="/login" state={{ from: location }} className="font-medium text-primary hover:underline">
                Sign in
              </Link>
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
};

const Mine = () => {
  const facilities = useLoad<{ data: Row[] }>("/api/partner/facilities");
  const organisations = useLoad<{ data: Organisation[] }>("/api/partner/organisations");
  const { ask, dialog } = useAsk();
  const navigate = useNavigate();

  const addFacility = () =>
    ask({
      title: "Register a facility",
      description: "You can stop at any time. Your draft is saved.",
      fields: [{ key: "name", label: "Facility name" }],
      confirm: "Start",
      action: async (v) => navigate(`/partner/facilities/${(await post<Row>("/api/partner/facilities", v)).id}`),
    });
  const addOrganisation = () =>
    ask({
      title: "Register an insurer or merchant",
      fields: [
        {
          key: "kind",
          label: "Kind",
          type: "choice",
          options: [
            ["HMO", "HMO"],
            ["INSURER", "Health insurer"],
            ["MERCHANT", "Merchant"],
          ],
        },
        { key: "name", label: "Name" },
      ],
      confirm: "Start",
      action: async (v) => navigate(`/partner/organisations/${(await post<Organisation>("/api/partner/organisations", v)).id}`),
    });

  const row = (to: string, name: string, detail: string, status: string) => (
    <Link key={to} to={to} className="flex items-center justify-between gap-4 rounded-lg border p-4 hover:bg-muted/50">
      <span>
        <span className="font-medium">{name}</span>
        <span className="block text-sm text-muted-foreground">{detail}</span>
      </span>
      <Status value={status} />
    </Link>
  );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Building2 className="h-5 w-5 text-primary" />
            Facilities
          </CardTitle>
          <Button size="sm" onClick={addFacility}>
            <Plus className="mr-2 h-4 w-4" />
            Register a facility
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <Loaded state={facilities}>
            {({ data }) =>
              data.length ? (
                data.map((f) =>
                  row(`/partner/facilities/${f.id}`, f.name, `${f.reference}${f.parentId ? ", branch" : ""}${f.isOwner ? "" : ", staff access"}`, f.status),
                )
              ) : (
                <p className="text-sm text-muted-foreground">No facilities yet. If you work at one, ask its owner to add your email under Team.</p>
              )
            }
          </Loaded>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="flex items-center gap-2 text-lg">
            <ShieldCheck className="h-5 w-5 text-primary" />
            Insurers and merchants
          </CardTitle>
          <Button size="sm" variant="outline" onClick={addOrganisation}>
            <Plus className="mr-2 h-4 w-4" />
            Register
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <Loaded state={organisations}>
            {({ data }) =>
              data.length ? (
                data.map((o) => row(`/partner/organisations/${o.id}`, o.name, `${o.reference}, ${o.kind === "HMO" ? "HMO" : words(o.kind)}`, o.status))
              ) : (
                <p className="text-sm text-muted-foreground">None yet.</p>
              )
            }
          </Loaded>
        </CardContent>
      </Card>
      {dialog}
    </div>
  );
};

export default PartnerHome;
