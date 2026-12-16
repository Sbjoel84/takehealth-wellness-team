import { lazy, Suspense, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BadgeCheck, Building2, List, LocateFixed, Map as MapIcon, MapPin, Search } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Choice, Empty, ErrorNote, Loading, Pages, Text, Tick, Title } from "@/components/ecosystem/common";
import { useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { dayKey, naira, query, type DirectoryMeta, type Meta, type PublicFacility } from "@/services/ecosystem";

const MapView = lazy(() => import("@/components/ecosystem/MapView"));

const FILTERS = ["q", "place", "category", "service", "availableOn", "openNow", "lat", "lng", "radiusKm", "page"] as const;

const FacilityDirectory = () => {
  const { toast } = useToast();
  // Kept in the address, so a search can be shared and Back returns to it.
  const [params, setParams] = useSearchParams();
  const active = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? ""])) as Record<(typeof FILTERS)[number], string>;
  const [form, setForm] = useState(active);
  const [view, setView] = useState<"list" | "map">("list");
  const [locating, setLocating] = useState(false);
  const meta = useLoad<DirectoryMeta>("/api/directory/meta");
  const results = useLoad<{ data: PublicFacility[]; meta: Meta }>(
    `/api/directory/facilities${query({ ...active, limit: view === "map" ? 100 : 12 })}`,
  );

  const apply = (changes: Partial<typeof active>) => {
    const next = { ...form, page: "", ...changes };
    setForm(next);
    setParams(Object.entries(next).filter(([, v]) => v));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    apply({});
  };
  const near = () => {
    if (active.lat) return apply({ lat: "", lng: "", radiusKm: "" });
    setLocating(true);
    navigator.geolocation?.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        apply({ lat: coords.latitude.toFixed(4), lng: coords.longitude.toFixed(4), radiusKm: "25" });
      },
      () => {
        setLocating(false);
        toast({ title: "We couldn't get your location", description: "Allow it in your browser, or type a place instead." });
      },
      { timeout: 15_000 },
    );
  };

  const facilities = useMemo(() => results.data?.data ?? [], [results.data]);
  const points = useMemo(
    () =>
      facilities
        .filter((f) => f.lat != null && f.lng != null)
        .map((f) => ({ id: f.id, name: f.name, detail: f.address ?? "", lat: f.lat!, lng: f.lng!, href: `/facilities/${f.id}` })),
    [facilities],
  );

  return (
    <Layout>
      <div className="container mx-auto max-w-6xl space-y-8 px-4 py-10 md:px-8">
        <Title
          title="Find a health or wellness facility"
          subtitle="TakeHealth checks the registration and licences of every facility listed here. Searching is free."
        />

        <form onSubmit={submit} className="grid gap-4 rounded-xl border bg-card p-5 md:grid-cols-4">
          <Text label="Facility or service" value={form.q} onChange={(q) => setForm({ ...form, q })} placeholder="e.g. dental check-up" />
          <Text label="Place" value={form.place} onChange={(place) => setForm({ ...form, place })} placeholder="City, area or state" />
          <Choice
            label="Category"
            value={form.category}
            onChange={(category) => apply({ category })}
            blank="All categories"
            options={(meta.data?.categories ?? []).map((c) => [c.code, c.name])}
          />
          <Text label="Free on" type="date" min={dayKey()} value={form.availableOn} onChange={(availableOn) => apply({ availableOn })} />
          <div className="flex flex-wrap items-center gap-4 md:col-span-4">
            <Button type="submit">
              <Search className="mr-2 h-4 w-4" />
              Search
            </Button>
            <Button type="button" variant={active.lat ? "default" : "outline"} onClick={near} disabled={locating}>
              <LocateFixed className="mr-2 h-4 w-4" />
              {locating ? "Finding you…" : active.lat ? "Near me: on" : "Near me"}
            </Button>
            {active.lat && (
              <div className="w-40">
                <Choice
                  hideLabel
                  label="Distance"
                  value={active.radiusKm}
                  onChange={(radiusKm) => apply({ radiusKm })}
                  options={["5", "10", "25", "50", "100"].map((km) => [km, `Within ${km} km`])}
                />
              </div>
            )}
            <Tick label="Open now" checked={!!active.openNow} onChange={(on) => apply({ openNow: on ? "true" : "" })} />
            <div className="ml-auto flex gap-2">
              <Button type="button" size="sm" variant={view === "list" ? "default" : "outline"} aria-pressed={view === "list"} onClick={() => setView("list")}>
                <List className="mr-2 h-4 w-4" />
                List
              </Button>
              <Button type="button" size="sm" variant={view === "map" ? "default" : "outline"} aria-pressed={view === "map"} onClick={() => setView("map")}>
                <MapIcon className="mr-2 h-4 w-4" />
                Map
              </Button>
            </div>
          </div>
        </form>

        {results.error ? (
          <ErrorNote onRetry={results.reload}>{results.error}</ErrorNote>
        ) : results.loading ? (
          <Loading />
        ) : !facilities.length ? (
          <Empty title="No facilities match yet">
            <p>Try another place or fewer filters. New facilities are added as soon as their documents are verified.</p>
            {params.size > 0 && (
              <Button className="mt-4" variant="outline" onClick={() => apply(Object.fromEntries(FILTERS.map((k) => [k, ""])))}>
                Clear filters
              </Button>
            )}
          </Empty>
        ) : (
          <>
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {results.data!.meta.total} {results.data!.meta.total === 1 ? "facility" : "facilities"}
            </p>
            {view === "map" ? (
              <Suspense fallback={<Loading />}>
                <MapView points={points} className="h-[32rem]" />
              </Suspense>
            ) : (
              <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                {facilities.map((f) => (
                  <FacilityCard key={f.id} facility={f} />
                ))}
              </div>
            )}
            {view === "list" && <Pages meta={results.data!.meta} onPage={(page) => apply({ page: String(page) })} />}
          </>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-muted/50 p-6">
          <div>
            <p className="font-serif text-xl font-semibold">Run a health or wellness facility?</p>
            <p className="text-muted-foreground">Register it, send your documents and take bookings through TakeHealth.</p>
          </div>
          <Button asChild>
            <Link to="/partner">
              <Building2 className="mr-2 h-4 w-4" />
              Register your facility
            </Link>
          </Button>
        </div>
      </div>
    </Layout>
  );
};

const FacilityCard = ({ facility: f }: { facility: PublicFacility }) => {
  const prices = f.services.flatMap((s) => s.priceKobo ?? []);
  return (
    <Card className="transition-shadow hover:shadow-md">
      <CardContent className="flex h-full flex-col gap-3 p-5">
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary" className="gap-1 bg-green-100 text-green-800 hover:bg-green-100">
            <BadgeCheck className="h-3.5 w-3.5" />
            Verified
          </Badge>
          {f.featured && <Badge variant="outline">Featured</Badge>}
          <Badge variant="outline">{f.openNow ? "Open now" : "Closed now"}</Badge>
        </div>
        <div>
          <h2 className="font-serif text-lg font-semibold">
            <Link to={`/facilities/${f.id}`} className="hover:underline">
              {f.name}
            </Link>
          </h2>
          <p className="text-sm text-muted-foreground">{f.type ?? f.category?.name}</p>
        </div>
        <p className="flex gap-2 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {[f.address, f.city, f.state].filter(Boolean).join(", ")}
            {f.distanceKm != null && ` (${f.distanceKm} km)`}
          </span>
        </p>
        <p className="line-clamp-2 text-sm">{f.services.map((s) => s.name).join(", ")}</p>
        <div className="mt-auto flex items-center justify-between pt-2">
          <span className="text-sm font-medium">{prices.length ? `From ${naira(Math.min(...prices))}` : "Prices on request"}</span>
          <Button size="sm" variant="outline" asChild>
            <Link to={`/facilities/${f.id}`} aria-label={`View ${f.name}`}>
              View
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

export default FacilityDirectory;
