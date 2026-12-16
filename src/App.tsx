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

// The facility marketplace loads only when someone opens it.
const FacilityDirectory = lazy(() => import("./pages/facilities/FacilityDirectory"));
const FacilityProfilePage = lazy(() => import("./pages/facilities/FacilityProfilePage"));
const PlansPage = lazy(() => import("./pages/PlansPage"));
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
const About = lazy(() => import("./pages/About"));
const Services = lazy(() => import("./pages/Services"));
const ServiceDetail = lazy(() => import("./pages/ServiceDetail"));
const PortalDashboard = lazy(() => import("./pages/portal/PortalDashboard"));
const Contact = lazy(() => import("./pages/Contact"));
const Health360 = lazy(() => import("./pages/Health360"));
const Login = lazy(() => import("./pages/Login"));
const Register = lazy(() => import("./pages/Register"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const NotFound = lazy(() => import("./pages/NotFound"));
const FAQs = lazy(() => import("./pages/FAQs"));
const Privacy = lazy(() => import("./pages/Privacy"));
const Terms = lazy(() => import("./pages/Terms"));
const Partners = lazy(() => import("./pages/Partners"));
const Newsroom = lazy(() => import("./pages/Newsroom"));
const Careers = lazy(() => import("./pages/Careers"));
const GetStarted = lazy(() => import("./pages/GetStarted"));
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
const Settings = lazy(() => import("./pages/admin/Settings"));

// Scroll to top on navigation
function ScrollToTop() {
  const { pathname } = useLocation();
  
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  
  return null;
}

const App = () => (
  <AuthProvider>
  <TooltipProvider>
    <Toaster />
    <Sonner />
    <BrowserRouter>
      <ScrollToTop />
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
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/faqs" element={<FAQs />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/partners" element={<Partners />} />
        <Route path="/news" element={<Newsroom />} />
        <Route path="/careers" element={<Careers />} />
        <Route path="/get-started" element={<GetStarted />} />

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
          <Route path="/portal/care" element={<CarePage />} />
          <Route path="/portal/payments/:reference" element={<PaymentDetail />} />
          <Route path="/partner/facilities/:id" element={<FacilityWorkspace />} />
          <Route path="/partner/organisations/:id" element={<OrganisationWorkspace />} />
        </Route>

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
    </BrowserRouter>
  </TooltipProvider>
  </AuthProvider>
);

export default App;
