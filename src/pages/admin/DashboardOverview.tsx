import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import {
  Users,
  Calendar,
  FileText,
  ArrowRight,
  Activity,
  TrendingUp,
  Heart,
  Dumbbell,
  Sparkles,
  Stethoscope,
  Brain,
  Salad,
  Scissors,
  RefreshCw,
  AlertCircle,
  WifiOff,
  Smartphone,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { dashboardService } from "../../services/dashboardService";
import { DashboardOverview as DashboardOverviewType, Appointment, Patient } from "@/lib/api-client";
import { useToast } from "@/hooks/use-toast";
import { StaffList } from "@/components/fitdesk/StaffList";

interface StatsCardProps {
  title: string;
  value: string | number;
  description: string;
  icon: React.ElementType;
  trend?: "up" | "down" | "stable";
  trendValue?: string;
}

const StatsCard = ({ title, value, description, icon: Icon, trend, trendValue }: StatsCardProps) => (
  <Card>
    <CardContent className="pt-6">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-muted-foreground">{title}</p>
          <p className="text-3xl font-bold mt-1">{value}</p>
          <div className="flex items-center gap-1 mt-1">
            {trend && (
              <span
                className={`text-xs font-medium ${
                  trend === "up" ? "text-green-600" : trend === "down" ? "text-red-600" : "text-muted-foreground"
                }`}
              >
                {trend === "up" && "↑"}
                {trend === "down" && "↓"}
                {trendValue}
              </span>
            )}
            <span className="text-xs text-muted-foreground">{description}</span>
          </div>
        </div>
        <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center">
          <Icon className="w-6 h-6 text-primary" />
        </div>
      </div>
    </CardContent>
  </Card>
);

const getInitials = (firstName: string, lastName: string) =>
  `${firstName?.[0] ?? ""}${lastName?.[0] ?? ""}`.toUpperCase() || "N/A";

const DashboardOverview = () => {
  const [timeRange, setTimeRange] = useState("today");
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<DashboardOverviewType | null>(null);
  const [recentPatients, setRecentPatients] = useState<Patient[]>([]);
  const [recentAppointments, setRecentAppointments] = useState<Appointment[]>([]);
  const [connectError, setConnectError] = useState<string | null>(null);
  const { toast } = useToast();

  const getDateRange = (range: string) => {
    const now = new Date();
    const pad = (d: Date) => d.toISOString().split("T")[0];
    switch (range) {
      case "week": {
        const start = new Date(now);
        start.setDate(now.getDate() - 7);
        return { from: pad(start), to: pad(now) };
      }
      case "month": {
        const start = new Date(now.getFullYear(), now.getMonth(), 1);
        return { from: pad(start), to: pad(now) };
      }
      case "quarter": {
        const start = new Date(now);
        start.setMonth(now.getMonth() - 3);
        return { from: pad(start), to: pad(now) };
      }
      default:
        return { from: pad(now), to: pad(now) };
    }
  };

  const fetchDashboardData = async () => {
    setLoading(true);
    setConnectError(null);
    try {
      const dateRange = getDateRange(timeRange);
      const [dashboardData, patientsData, appointmentsData] = await Promise.all([
        dashboardService.getOverview(dateRange),
        dashboardService.getRecentPatients(5),
        dashboardService.getRecentAppointments(5),
      ]);
      setOverview(dashboardData);
      setRecentPatients(patientsData.data || []);
      setRecentAppointments(appointmentsData.data || []);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to connect to the server.";
      setConnectError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, [timeRange]);

  const stats = overview?.overview;

  return (
    <div className="p-6 lg:p-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="font-serif text-2xl lg:text-3xl font-bold">Dashboard</h1>
          <p className="text-muted-foreground mt-1">Welcome back! Here's what's happening.</p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={timeRange} onValueChange={setTimeRange}>
            <SelectTrigger className="w-[140px]">
              <SelectValue placeholder="Select range" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="today">Today</SelectItem>
              <SelectItem value="week">This Week</SelectItem>
              <SelectItem value="month">This Month</SelectItem>
              <SelectItem value="quarter">This Quarter</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={fetchDashboardData} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-2 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Backend connection error banner */}
      {connectError && (
        <div className="flex items-start gap-3 p-4 bg-amber-50 border border-amber-200 rounded-xl">
          <WifiOff className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="font-medium text-amber-800 text-sm">Backend server unreachable</p>
            <p className="text-amber-700 text-sm mt-0.5">
              {connectError.includes("401") || connectError.includes("Session")
                ? "You are not logged in. Log in to see live data."
                : "The server may be starting up (cold start takes ~30 s). Click Refresh to try again."}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="border-amber-300 text-amber-800 hover:bg-amber-100 flex-shrink-0"
            onClick={() => { setConnectError(null); fetchDashboardData(); }}
            disabled={loading}
          >
            <RefreshCw className={`w-3 h-3 mr-1 ${loading ? "animate-spin" : ""}`} />
            Retry
          </Button>
        </div>
      )}

      {/* Waiting for review */}
      {(overview?.newAppSubmissions || overview?.pendingRegistrations) ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[
            { to: "/admin/app-inbox", icon: Smartphone, count: overview.newAppSubmissions, label: "from the mobile app to review" },
            { to: "/admin/onboarding", icon: FileText, count: overview.pendingRegistrations, label: overview.pendingRegistrations === 1 ? "registration to review" : "registrations to review" },
          ].map(({ to, icon: Icon, count, label }) =>
            count ? (
              <Link key={to} to={to} className="flex items-center gap-4 rounded-xl border bg-card p-4 transition-colors hover:bg-muted/50">
                <Icon className="h-6 w-6 text-primary" />
                <span className="flex-1"><strong>{count}</strong> {label}</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            ) : null
          )}
        </div>
      ) : null}

      {/* Stats Cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <StatsCard
          title="Total Patients"
          value={stats?.patients?.total ?? 0}
          description={`${stats?.patients?.new ?? 0} new this period`}
          icon={Users}
          trend={stats?.patients?.newDelta != null ? (stats.patients.newDelta >= 0 ? "up" : "down") : undefined}
          trendValue={stats?.patients?.newDelta != null ? `${Math.abs(stats.patients.newDelta)}%` : undefined}
        />
        <StatsCard
          title="Appointments"
          value={stats?.appointments?.total ?? 0}
          description={`${stats?.appointments?.pending ?? 0} pending`}
          icon={Calendar}
        />
        <StatsCard
          title="Active Users"
          value={stats?.users?.active ?? 0}
          description={`${stats?.users?.new ?? 0} new this period`}
          icon={FileText}
        />
        <StatsCard
          title="Completed"
          value={stats?.appointments?.completed ?? 0}
          description="Appointments"
          icon={TrendingUp}
          trend={stats?.appointments?.completedDelta != null ? (stats.appointments.completedDelta >= 0 ? "up" : "down") : "up"}
          trendValue={stats?.appointments?.completedDelta != null ? `${Math.abs(stats.appointments.completedDelta)}%` : ""}
        />
      </div>

      {/* Content Grid */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Recent Patients */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-lg">Recent Patients</CardTitle>
            <Link to="/admin/clients">
              <Button variant="ghost" size="sm">
                View All
                <ArrowRight className="w-4 h-4 ml-2" />
              </Button>
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="flex items-center justify-center h-40">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
              </div>
            ) : recentPatients.length > 0 ? (
              <div className="divide-y">
                {recentPatients.map((patient) => (
                  <div key={patient.id} className="flex items-center gap-4 p-4">
                    <Avatar>
                      <AvatarFallback className="bg-primary/10 text-primary">
                        {getInitials(patient.firstName, patient.lastName)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1 min-w-0">
                      <p className="font-medium truncate">{patient.firstName} {patient.lastName}</p>
                      <p className="text-sm text-muted-foreground truncate">{patient.phone || "No phone"}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-medium capitalize">{patient.gender?.toLowerCase().replace("_", " ") || "—"}</p>
                      <p className="text-xs text-muted-foreground">
                        {patient.createdAt ? new Date(patient.createdAt).toLocaleDateString() : "N/A"}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-8 text-muted-foreground">No recent patients</div>
            )}
          </CardContent>
        </Card>

        {/* Recent Appointments */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-lg">Recent Appointments</CardTitle>
            <Link to="/admin/appointments">
              <Button variant="ghost" size="sm">
                View All
                <ArrowRight className="w-4 h-4 ml-2" />
              </Button>
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="flex items-center justify-center h-40">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
              </div>
            ) : recentAppointments.length > 0 ? (
              <div className="divide-y">
                {recentAppointments.map((appointment) => {
                  const patientName = appointment.patient
                    ? `${appointment.patient.firstName} ${appointment.patient.lastName}`
                    : "Unknown";
                  const initials = appointment.patient
                    ? getInitials(appointment.patient.firstName, appointment.patient.lastName)
                    : "N/A";
                  return (
                    <div key={appointment.id} className="flex items-center gap-4 p-4">
                      <Avatar>
                        <AvatarFallback className="bg-primary/10 text-primary">{initials}</AvatarFallback>
                      </Avatar>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium truncate">{patientName}</p>
                        <p className="text-sm text-muted-foreground truncate">
                          {appointment.service?.name || appointment.type?.replace("_", " ") || "General"}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-medium">
                          {appointment.scheduledAt
                            ? new Date(appointment.scheduledAt).toLocaleDateString()
                            : "N/A"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {appointment.scheduledAt
                            ? new Date(appointment.scheduledAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                            : ""}
                        </p>
                      </div>
                      <span
                        className={`px-2 py-1 rounded-full text-xs font-medium ${
                          appointment.status === "PENDING"
                            ? "bg-yellow-100 text-yellow-800"
                            : appointment.status === "CONFIRMED"
                            ? "bg-green-100 text-green-800"
                            : appointment.status === "CANCELLED"
                            ? "bg-red-100 text-red-800"
                            : appointment.status === "COMPLETED"
                            ? "bg-blue-100 text-blue-800"
                            : "bg-gray-100 text-gray-800"
                        }`}
                      >
                        {appointment.status}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-8 text-muted-foreground">No recent appointments</div>
            )}
          </CardContent>
        </Card>
      </div>

      <StaffList />

      {/* Service Management */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Service Management</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-4 lg:grid-cols-9">
            <Link to="/admin/clients?service=COUNSELLING">
              <Button variant="outline" className="h-auto py-4 flex-col gap-2 w-full">
                <Brain className="w-6 h-6 text-primary" />
                <span>Counselling</span>
              </Button>
            </Link>
            <Link to="/admin/appointments?service=DENTAL">
              <Button variant="outline" className="h-auto py-4 flex-col gap-2 w-full">
                <Stethoscope className="w-6 h-6 text-primary" />
                <span>Dental Care</span>
              </Button>
            </Link>
            <Link to="/admin/clients?service=FITNESS">
              <Button variant="outline" className="h-auto py-4 flex-col gap-2 w-full">
                <Dumbbell className="w-6 h-6 text-primary" />
                <span>Gym & Fitness</span>
              </Button>
            </Link>
            <Link to="/admin/clients">
              <Button variant="outline" className="h-auto py-4 flex-col gap-2 w-full">
                <Scissors className="w-6 h-6 text-primary" />
                <span>Skin Care</span>
              </Button>
            </Link>
            <Link to="/admin/appointments?service=ELITE_SPORT">
              <Button variant="outline" className="h-auto py-4 flex-col gap-2 w-full">
                <Activity className="w-6 h-6 text-primary" />
                <span>Elite Sport</span>
              </Button>
            </Link>
            <Link to="/admin/appointments?service=REHAB">
              <Button variant="outline" className="h-auto py-4 flex-col gap-2 w-full">
                <Heart className="w-6 h-6 text-primary" />
                <span>Rehabilitation</span>
              </Button>
            </Link>
            <Link to="/admin/clients?service=NUTRITION">
              <Button variant="outline" className="h-auto py-4 flex-col gap-2 w-full">
                <Salad className="w-6 h-6 text-primary" />
                <span>Nutrition</span>
              </Button>
            </Link>
            <Link to="/admin/appointments?service=SPA">
              <Button variant="outline" className="h-auto py-4 flex-col gap-2 w-full">
                <Sparkles className="w-6 h-6 text-primary" />
                <span>Spa & Massage</span>
              </Button>
            </Link>
            <Link to="/admin/onboarding">
              <Button variant="outline" className="h-auto py-4 flex-col gap-2 w-full">
                <FileText className="w-6 h-6 text-primary" />
                <span>All Forms</span>
              </Button>
            </Link>
          </div>
        </CardContent>
      </Card>

      {/* Quick Actions */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Quick Actions</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-3">
            <Link to="/admin/clients">
              <Button variant="outline">
                <Users className="w-4 h-4 mr-2" />
                Manage Clients
              </Button>
            </Link>
            <Link to="/admin/appointments">
              <Button variant="outline">
                <Calendar className="w-4 h-4 mr-2" />
                View Appointments
              </Button>
            </Link>
            <Link to="/admin/onboarding">
              <Button variant="outline">
                <FileText className="w-4 h-4 mr-2" />
                Review Applications
              </Button>
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default DashboardOverview;
