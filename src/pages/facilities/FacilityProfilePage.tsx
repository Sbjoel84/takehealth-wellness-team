import { lazy, Suspense, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { BadgeCheck, Clock, Globe, Mail, MapPin, Navigation, Phone, ShieldCheck } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Choice, Loaded, Loading, Note, Text } from "@/components/ecosystem/common";
import { SlotPicker } from "@/components/ecosystem/SlotPicker";
import { useAction, useLoad } from "@/hooks/useLoad";
import { useAuth } from "@/hooks/useAuth";
import {
  DAYS,
  goToPayment,
  naira,
  post,
  type Booking,
  type FacilityProfile,
  type Payment,
} from "@/services/ecosystem";

const MapView = lazy(() => import("@/components/ecosystem/MapView"));

const FacilityProfilePage = () => {
  const { id } = useParams();
  const facility = useLoad<FacilityProfile>(`/api/directory/facilities/${id}`);
  return (
    <Layout>
      <div className="container mx-auto max-w-6xl px-4 py-10 md:px-8">
        <Link to="/facilities" className="mb-6 inline-block text-sm font-medium text-primary hover:underline">
          All facilities
        </Link>
        <Loaded state={facility}>{(f) => <Profile key={f.id} facility={f} />}</Loaded>
      </div>
    </Layout>
  );
};

const Profile = ({ facility: f }: { facility: FacilityProfile }) => {
  const points = useMemo(() => (f.lat != null && f.lng != null ? [{ id: f.id, name: f.name, lat: f.lat, lng: f.lng }] : []), [f]);
  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
      <div className="space-y-6">
        <div>
          <div className="mb-3 flex flex-wrap gap-2">
            <Badge variant="secondary" className="gap-1 bg-green-100 text-green-800 hover:bg-green-100">
              <BadgeCheck className="h-3.5 w-3.5" />
              Verified by TakeHealth
            </Badge>
            <Badge variant="outline">{f.openNow ? "Open now" : "Closed now"}</Badge>
          </div>
          <h1 className="font-serif text-3xl font-bold md:text-4xl">{f.name}</h1>
          <p className="mt-1 text-muted-foreground">{[f.type, f.category?.name].filter(Boolean).join(", ")}</p>
          {f.description && <p className="mt-4 whitespace-pre-line">{f.description}</p>}
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Services and prices</CardTitle>
          </CardHeader>
          <CardContent className="divide-y">
            {f.services.map((s) => (
              <div key={s.id} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
                <div>
                  <p className="font-medium">{s.name}</p>
                  {s.description && <p className="text-sm text-muted-foreground">{s.description}</p>}
                  {s.durationMinutes && <p className="text-xs text-muted-foreground">{s.durationMinutes} minutes</p>}
                </div>
                <p className="shrink-0 font-medium">{naira(s.priceKobo)}</p>
              </div>
            ))}
          </CardContent>
        </Card>

        {f.insurers.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <ShieldCheck className="h-5 w-5 text-primary" />
                Insurance accepted
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {f.insurers.map((i) => (
                  <Badge key={i.id} variant="secondary">
                    {i.name}
                  </Badge>
                ))}
              </div>
              <p className="text-sm text-muted-foreground">
                These accreditations are checked against evidence. Ask your insurer what your own plan covers.
              </p>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Contact and location</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p className="flex gap-3">
              <MapPin className="h-5 w-5 shrink-0 text-primary" />
              {[f.address, f.city, f.lga, f.state].filter(Boolean).join(", ")}
            </p>
            {f.phone && (
              <a href={`tel:${f.phone}`} className="flex gap-3 hover:underline">
                <Phone className="h-5 w-5 shrink-0 text-primary" />
                {f.phone}
              </a>
            )}
            {f.email && (
              <a href={`mailto:${f.email}`} className="flex gap-3 hover:underline">
                <Mail className="h-5 w-5 shrink-0 text-primary" />
                {f.email}
              </a>
            )}
            {f.website && (
              <a href={f.website} target="_blank" rel="noopener noreferrer nofollow" className="flex gap-3 hover:underline">
                <Globe className="h-5 w-5 shrink-0 text-primary" />
                {f.website}
              </a>
            )}
            {points.length > 0 && (
              <>
                <Suspense fallback={<Loading />}>
                  <MapView points={points} className="h-64" />
                </Suspense>
                <Button variant="outline" size="sm" asChild>
                  <a href={`https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lng}`} target="_blank" rel="noopener noreferrer">
                    <Navigation className="mr-2 h-4 w-4" />
                    Get directions
                  </a>
                </Button>
              </>
            )}
          </CardContent>
        </Card>

        {f.branches.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Other branches</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {f.branches.map((b) => (
                <p key={b.id}>
                  <Link to={`/facilities/${b.id}`} className="font-medium text-primary hover:underline">
                    {b.name}
                  </Link>{" "}
                  <span className="text-muted-foreground">{[b.address, b.city].filter(Boolean).join(", ")}</span>
                </p>
              ))}
            </CardContent>
          </Card>
        )}
      </div>

      <div className="space-y-6 lg:sticky lg:top-24 lg:self-start">
        <BookingCard facility={f} />
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Clock className="h-5 w-5 text-primary" />
              Opening hours
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="space-y-1.5 text-sm">
              {[1, 2, 3, 4, 5, 6, 0].map((day) => {
                const open = f.hours.filter((h) => h.day === day);
                return (
                  <div key={day} className="flex justify-between gap-4">
                    <dt>{DAYS[day]}</dt>
                    <dd className={open.length ? "" : "text-muted-foreground"}>
                      {open.map((h) => (h.open === "00:00" && h.close === "24:00" ? "24 hours" : `${h.open} to ${h.close}`)).join(", ") || "Closed"}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

const BookingCard = ({ facility: f }: { facility: FacilityProfile }) => {
  const { isAuthenticated, isAdmin } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { busy, run } = useAction();
  const [serviceId, setServiceId] = useState(f.services.length === 1 ? f.services[0].id : "");
  const [slot, setSlot] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [chosenMethod, setMethod] = useState("");
  // Counts refused bookings, so the free times are checked again after one.
  const [attempt, setAttempt] = useState(0);

  const service = f.services.find((s) => s.id === serviceId);
  const methods: [string, string][] = [
    ...(f.payment.platform && service?.priceKobo ? [["PLATFORM", "Pay now through TakeHealth"] as [string, string]] : []),
    ...(f.payment.direct ? [["DIRECT", "Pay the facility at the visit"] as [string, string]] : []),
  ];
  const method = methods.some(([m]) => m === chosenMethod) ? chosenMethod : (methods[0]?.[0] ?? "");

  const book = () =>
    run(async () => {
      let booking: Booking;
      try {
        booking = await post<Booking>("/api/client/bookings", {
          facilityId: f.id,
          serviceId,
          scheduledAt: slot,
          paymentMethod: method,
          phone,
          note,
        });
      } catch (err) {
        setSlot("");
        setAttempt((n) => n + 1);
        throw err;
      }
      if (method === "PLATFORM") {
        try {
          if (goToPayment(await post<Payment>(`/api/client/bookings/${booking.id}/pay`))) return;
        } catch {
          // The booking stands. Paying can be tried again from the bookings page.
        }
      }
      navigate("/portal/care");
    }, method === "DIRECT" ? "Booking sent. The facility will confirm it." : undefined);

  return (
    <Card className="border-primary/30">
      <CardHeader>
        <CardTitle className="text-lg">Book a visit</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <Choice
          label="Service"
          value={serviceId}
          blank="Choose a service"
          onChange={(v) => {
            setServiceId(v);
            setSlot("");
          }}
          options={f.services.map((s) => [s.id, `${s.name} (${naira(s.priceKobo)})`])}
        />
        {serviceId && <SlotPicker key={`${serviceId}-${attempt}`} facilityId={f.id} serviceId={serviceId} slot={slot} onSlot={setSlot} />}
        {!isAuthenticated ? (
          <>
            <Button className="w-full" asChild>
              <Link to="/login" state={{ from: location }}>
                Sign in to book
              </Link>
            </Button>
            <p className="text-center text-sm text-muted-foreground">
              New here?{" "}
              <Link to="/get-started" className="font-medium text-primary hover:underline">
                Create an account
              </Link>
            </p>
          </>
        ) : isAdmin ? (
          <Note>Admin accounts can't book visits here. Use Appointments in the admin area.</Note>
        ) : !methods.length ? (
          <Note>This facility isn't taking online bookings for this service. Call to book.</Note>
        ) : (
          <>
            <Choice label="How to pay" value={method} onChange={setMethod} options={methods} />
            <Text label="Your phone number" type="tel" autoComplete="tel" value={phone} onChange={setPhone} />
            <Text label="Note (optional)" long value={note} onChange={setNote} />
            <Button className="w-full" disabled={busy || !slot || phone.trim().length < 7} onClick={book}>
              {busy ? "Booking…" : method === "PLATFORM" ? `Book and pay ${naira(service?.priceKobo)}` : "Send booking"}
            </Button>
            <p className="text-xs text-muted-foreground">
              {f.name} will see your name, phone number and note. It can't see your health records.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
};

export default FacilityProfilePage;
