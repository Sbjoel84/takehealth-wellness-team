import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import { lazy, Suspense, useEffect } from "react";
import { PageLoader } from "@/components/ui/PageLoader";
import Index from "./pages/Index";
import PrivateRoute from "./components/auth/PrivateRoute";
import ClientRoute from "./components/auth/ClientRoute";
import { AuthProvider } from "./hooks/useAuth";
import { ConnectionBanner } from "./components/system/ConnectionBanner";
import { ErrorBoundary } from "./components/system/ErrorBoundary";

/** Pages people open most. They download while the first page is being read, so they open at once. */
const popular: (() => Promise<unknown>)[] = [];
const soon = (load: Parameters<typeof lazy>[0]) => {
  popular.push(load);
  return lazy(load);
};
const downloadPopular = () => {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (connection?.saveData) return;
  // A failure here is harmless: the page is asked for again when it is opened.
  for (const load of popular) void load().catch(() => {});
};

// The facility marketplace loads only when someone opens it.
const FacilityDirectory = soon(() => import("./pages/facilities/FacilityDirectory"));
const FacilityProfilePage = lazy(() => import("./pages/facilities/FacilityProfilePage"));
const PlansPage = soon(() => import("./pages/PlansPage"));
const Marketplace = lazy(() => import("./pages/Marketplace"));
const CarePage = lazy(() => import("./pages/client/CarePage"));
const PaymentReturn = lazy(() => import("./pages/client/PaymentPages").then((m) => ({ default: m.PaymentReturn })));
const PaymentDetail = lazy(() => import("./pages/client/PaymentPages").then((m) => ({ default: m.PaymentDetail })));
const PartnerHome = lazy(() => import("./pages/partner/PartnerHome"));
const FacilityWorkspace = lazy(() => import("./pages/partner/FacilityWorkspace"));
const OrganisationWorkspace = lazy(() => import("./pages/partner/OrganisationWorkspace"));
const FacilityList = lazy(() => import("./pages/admin/Facilities").then((m) => ({ default: m.FacilityList })));
const FacilityReview = lazy(() => import("./pages/admin/Facilities").then((m) => ({ default: m.FacilityReview })));
const OrganisationList = lazy(() => import("./pages/admin/Organisations").then((m) => ({ default: m.OrganisationList })));
const OrganisationReview = lazy(() => import("./pages/admin/Organisations").then((m) => ({ default: m.OrganisationReview })));
const Money = lazy(() => import("./pages/admin/Money"));
const OnboardingSettings = lazy(() => import("./pages/admin/OnboardingSettings"));
const AuditLog = lazy(() => import("./pages/admin/AuditLog"));

// Each page is downloaded when it is first opened, so visitors never load the admin area.
const About = soon(() => import("./pages/About"));
const Services = soon(() => import("./pages/Services"));
const ServiceDetail = soon(() => import("./pages/ServiceDetail"));
const PortalDashboard = lazy(() => import("./pages/portal/PortalDashboard"));
const Contact = soon(() => import("./pages/Contact"));
const Health360 = soon(() => import("./pages/Health360"));
const Login = soon(() => import("./pages/Login"));
const Register = soon(() => import("./pages/Register"));
const SignUp = soon(() => import("./pages/SignUp"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Gate = lazy(() => import("./pages/fitdesk/Gate"));
const FitdeskLogin = lazy(() => import("./pages/fitdesk/FitdeskLogin"));
const Station = lazy(() => import("./pages/fitdesk/Station"));
const GateCheckin = lazy(() => import("./pages/fitdesk/GateCheckin"));
const NotFound = lazy(() => import("./pages/NotFound"));
const FAQs = lazy(() => import("./pages/FAQs"));
const Privacy = lazy(() => import("./pages/Privacy"));
const Terms = lazy(() => import("./pages/Terms"));
const Partners = lazy(() => import("./pages/Partners"));
const Newsroom = lazy(() => import("./pages/Newsroom"));
const Careers = lazy(() => import("./pages/Careers"));
const GetStarted = soon(() => import("./pages/GetStarted"));
const AdminLayout = lazy(() => import("./components/layout/AdminLayout"));
const DashboardOverview = lazy(() => import("./pages/admin/DashboardOverview"));
const ClientList = lazy(() => import("./pages/admin/ClientList"));
const AddClient = lazy(() => import("./pages/admin/AddClient"));
const AppointmentList = lazy(() => import("./pages/admin/AppointmentList"));
const AddAppointment = lazy(() => import("./pages/admin/AddAppointment"));
const RegistrationList = lazy(() => import("./pages/admin/RegistrationList"));
const AppSubmissions = lazy(() => import("./pages/admin/AppSubmissions"));
const PlanOrders = lazy(() => import("./pages/admin/PlanOrders"));
const ServiceProviderManagement = lazy(() => import("./pages/admin/ServiceProviderManagement"));
const ClientProgressTracking = lazy(() => import("./pages/admin/ClientProgressTracking"));
const CommunicationHub = lazy(() => import("./pages/admin/CommunicationHub"));
const DocumentsPage = lazy(() => import("./pages/admin/Documents"));
const FitdeskOverview = lazy(() => import("./pages/admin/FitdeskOverview"));
const GymPortal = lazy(() => import("./pages/portal/GymPortal"));
const Operations = lazy(() => import("./pages/admin/Operations"));
const AfitImports = lazy(() => import("./pages/admin/AfitImports"));
const StaffAccess = lazy(() => import("./pages/admin/StaffAccess"));
const Attendance = lazy(() => import("./pages/admin/Attendance"));
const MemberPage = lazy(() => import("./pages/admin/MemberPage"));
const Approvals = lazy(() => import("./pages/admin/Approvals"));
const Announcements = lazy(() => import("./pages/admin/Announcements"));
const MyPass = lazy(() => import("./pages/admin/MyPass"));
const Security = lazy(() => import("./pages/Security"));
const GoogleReturn = lazy(() => import("./pages/GoogleReturn"));
const TrainersWorkouts = lazy(() => import("./pages/admin/TrainersWorkouts"));
const Assessments = lazy(() => import("./pages/admin/Assessments"));
const GymMembership = lazy(() => import("./pages/admin/GymMembership"));
const Settings = lazy(() => import("./pages/admin/Settings"));

// Scroll to top on navigation
function ScrollToTop() {
  const { pathname } = useLocation();
  
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  
  return null;
}

const App = () => {
  useEffect(() => {
    const timer = setTimeout(downloadPopular, 2_000);
    return () => clearTimeout(timer);
  }, []);

  return (
  <AuthProvider>
  <TooltipProvider>
    <Toaster />
    <Sonner />
    {/* Keeps the current page on screen until the next one is ready, instead of a spinner. */}
    <BrowserRouter future={{ v7_startTransition: true }}>
      <ScrollToTop />
      <ConnectionBanner />
      <ErrorBoundary>
      <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/" element={<Index />} />
        <Route path="/about" element={<About />} />
        <Route path="/services" element={<Services />} />
        <Route path="/services/:serviceSlug" element={<ServiceDetail />} />
        <Route path="/contact" element={<Contact />} />
        <Route path="/health360" element={<Health360 />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/signup" element={<SignUp />} />
        <Route path="/signup" element={<SignUp />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/faqs" element={<FAQs />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/partners" element={<Partners />} />
        <Route path="/news" element={<Newsroom />} />
        <Route path="/careers" element={<Careers />} />
        <Route path="/get-started" element={<GetStarted />} />
        <Route path="/fitdesk" element={<Gate />} />
        <Route path="/fitdesk/station" element={<Station />} />
        <Route path="/fitdesk/login" element={<FitdeskLogin />} />
        <Route path="/fitdesk/register" element={<SignUp staffOnly />} />
        <Route path="/gate-checkin" element={<GateCheckin />} />

        {/* Facility marketplace: public */}
        <Route path="/facilities" element={<FacilityDirectory />} />
        <Route path="/facilities/:id" element={<FacilityProfilePage />} />
        <Route path="/plans" element={<PlansPage />} />
        <Route path="/marketplace" element={<Marketplace />} />
        <Route path="/payments/return" element={<PaymentReturn />} />
        <Route path="/partner" element={<PartnerHome />} />

        {/* Client Portal — protected, clients only */}
        <Route element={<ClientRoute />}>
          <Route path="/portal" element={<PortalDashboard />} />
          <Route path="/portal/gym" element={<GymPortal />} />
          <Route path="/portal/care" element={<CarePage />} />
          <Route path="/portal/payments/:reference" element={<PaymentDetail />} />
          <Route path="/partner/facilities/:id" element={<FacilityWorkspace />} />
          <Route path="/partner/organisations/:id" element={<OrganisationWorkspace />} />
        </Route>

        <Route path="/auth/google" element={<GoogleReturn />} />
        <Route path="/security" element={<Security />} />

        {/* Admin Dashboard Routes — protected */}
        <Route element={<PrivateRoute />}>
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<DashboardOverview />} />
            <Route path="clients" element={<ClientList />} />
            <Route path="clients/add" element={<AddClient />} />
            <Route path="onboarding" element={<RegistrationList />} />
            <Route path="app-inbox" element={<AppSubmissions />} />
            <Route path="plan-orders" element={<PlanOrders />} />
            <Route path="appointments" element={<AppointmentList />} />
            <Route path="appointments/new" element={<AddAppointment />} />
            <Route path="providers" element={<ServiceProviderManagement />} />
            <Route path="progress" element={<ClientProgressTracking />} />
            <Route path="communications" element={<CommunicationHub />} />
            <Route path="documents" element={<DocumentsPage />} />
            <Route path="fitdesk" element={<FitdeskOverview />} />
            <Route path="gym" element={<GymMembership />} />
            <Route path="assessments" element={<Assessments />} />
            <Route path="trainers" element={<TrainersWorkouts />} />
            <Route path="afit" element={<AfitImports />} />
            <Route path="staff" element={<StaffAccess />} />
            <Route path="attendance" element={<Attendance />} />
            <Route path="gym/members/:patientId" element={<MemberPage />} />
            <Route path="approvals" element={<Approvals />} />
            <Route path="announcements" element={<Announcements />} />
            <Route path="my-pass" element={<MyPass />} />
            <Route path="operations" element={<Operations />} />
            <Route path="settings" element={<Settings />} />
            <Route path="facilities" element={<FacilityList />} />
            <Route path="facilities/:id" element={<FacilityReview />} />
            <Route path="organisations" element={<OrganisationList />} />
            <Route path="organisations/:id" element={<OrganisationReview />} />
            <Route path="money" element={<Money />} />
            <Route path="facility-rules" element={<OnboardingSettings />} />
            <Route path="audit" element={<AuditLog />} />
          </Route>
        </Route>
        
        {/* Service Registration Routes - Linked to Admin Dashboard */}
        <Route path="/services/gym" element={<Services />} />
        <Route path="/services/spa" element={<Services />} />
        <Route path="/services/skincare" element={<Services />} />
        <Route path="/services/dental" element={<Services />} />
        <Route path="/services/elite" element={<Services />} />
        <Route path="/services/rehab" element={<Services />} />
        <Route path="/services/nutrition" element={<Services />} />
        <Route path="/services/counselling" element={<Services />} />

        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
      </ErrorBoundary>
    </BrowserRouter>
  </TooltipProvider>
  </AuthProvider>
  );
};

export default App;
