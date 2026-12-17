import { Suspense, useState } from "react";
import { Outlet } from "react-router-dom";
import { PageLoader } from "@/components/ui/PageLoader";
import AdminSidebar, { AdminHeader } from "./AdminSidebar";
import { NotificationBell } from "./NotificationBell";

const AdminLayout = () => {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="min-h-screen bg-muted/30">
      {/* Mobile Sidebar */}
      <AdminSidebar open={sidebarOpen} setOpen={setSidebarOpen} />

      {/* Mobile Header */}
      <AdminHeader setOpen={setSidebarOpen} />

      {/* Main Content */}
      <div className="lg:pl-64 pt-16 lg:pt-0">
        <div className="flex justify-end px-6 pt-4 lg:px-8"><NotificationBell /></div>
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
