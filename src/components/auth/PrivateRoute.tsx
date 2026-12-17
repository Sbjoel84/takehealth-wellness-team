import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { Loader2 } from "lucide-react";
import { inFitdesk } from "@/lib/fitdeskMode";
import { canOpen, firstAllowed, useStaffAccess } from "@/hooks/useStaffAccess";

const PrivateRoute = () => {
  const location = useLocation();
  const { isAuthenticated, isAdmin, isLoading } = useAuth();
  const staff = useStaffAccess();

  if (isLoading || (isAuthenticated && !isAdmin && staff.loading)) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to={inFitdesk(location.pathname) ? "/fitdesk/login" : "/login"} state={{ from: location }} replace />;
  }

  if (isAdmin) return <Outlet />;

  // Clients have accounts too. FitDesk staff (trainers, reception, department roles) may open only the
  // screens their pages allow; the server enforces the same list on every request.
  if (!staff.isStaff) return <Navigate to="/portal" replace />;
  const path = location.pathname.replace(/\/+$/, "");
  if (canOpen(path, staff.pages)) return <Outlet />;
  const next = firstAllowed(staff.pages);
  return <Navigate to={next ?? "/portal"} replace />;
};

export default PrivateRoute;
