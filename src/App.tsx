import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import { lazy, Suspense, useEffect } from "react";
import Index from "./pages/Index";
import About from "./pages/About";
import Services from "./pages/Services";
import ServiceDetail from "./pages/ServiceDetail";
import PortalDashboard from "./pages/portal/PortalDashboard";
import Contact from "./pages/Contact";
import Health360 from "./pages/Health360";
import Login from "./pages/Login";
import Register from "./pages/Register";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import NotFound from "./pages/NotFound";
import FAQs from "./pages/FAQs";
import Privacy from "./pages/Privacy";
import Terms from "./pages/Terms";
import Partners from "./pages/Partners";
import Newsroom from "./pages/Newsroom";
import Careers from "./pages/Careers";
import GetStarted from "./pages/GetStarted";
import AdminLayout from "./components/layout/AdminLayout";
import DashboardOverview from "./pages/admin/DashboardOverview";
import ClientList from "./pages/admin/ClientList";
import AddClient from "./pages/admin/AddClient";
import AppointmentList from "./pages/admin/AppointmentList";
import AddAppointment from "./pages/admin/AddAppointment";
import RegistrationList from "./pages/admin/RegistrationList";
import AppSubmissions from "./pages/admin/AppSubmissions";
import ServiceProviderManagement from "./pages/admin/ServiceProviderManagement";
import ClientProgressTracking from "./pages/admin/ClientProgressTracking";
import CommunicationHub from "./pages/admin/CommunicationHub";
import DocumentsPage from "./pages/admin/Documents";
import Settings from "./pages/admin/Settings";
import PrivateRoute from "./components/auth/PrivateRoute";
import ClientRoute from "./components/auth/ClientRoute";
import { AuthProvider } from "./hooks/useAuth";
import { Loading } from "./components/ecosystem/common";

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
      <Suspense fallback={<Loading />}>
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
