import { Suspense, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { FitdeskShell } from "@/components/fitdesk/FitdeskShell";
import { inFitdesk } from "@/lib/fitdeskMode";
import { PageLoader } from "@/components/ui/PageLoader";
import AdminSidebar, { AdminHeader } from "./AdminSidebar";
import { AdminTools } from "./AdminTools";

const AdminLayout = () => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { pathname } = useLocation();
  if (inFitdesk(pathname)) return <FitdeskShell />;

  return (
    <div className="min-h-screen bg-muted/30">
      {/* Mobile Sidebar */}
      <AdminSidebar open={sidebarOpen} setOpen={setSidebarOpen} />

      {/* Mobile Header */}
      <AdminHeader setOpen={setSidebarOpen} />

      {/* Main Content */}
      <div className="lg:pl-64 pt-16 lg:pt-0">
        <AdminTools />
        <main className="min-h-screen">
          {/* Keeps the sidebar on screen while the next page downloads. */}
          <Suspense fallback={<PageLoader />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
};

export default AdminLayout;
