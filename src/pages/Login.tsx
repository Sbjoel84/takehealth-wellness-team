import { useState } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import { Eye, EyeOff, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { ApiError } from "../services/api";
import { authService, TwoFactorRequired } from "@/services/authService";
import { isAdminRole } from "@/services/types";
import { fitdeskApi } from "@/services/fitdesk";
import { GoogleButton } from "@/components/fitdesk/GoogleButton";
import { useAuth } from "@/hooks/useAuth";
import loginImage from "@/assets/spa.jpg";

const Login = () => {
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [formData, setFormData] = useState({
    email: "",
    password: "",
  });
  const { toast } = useToast();
  const { login, verifyCode } = useAuth();
  // Set once the password was accepted and the account has two-step sign-in.
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState("");
  const navigate = useNavigate();
  const location = useLocation();
  const origin = (location.state as { from?: { pathname: string; search?: string } })?.from;
  const from = origin && origin.pathname + (origin.search ?? "");

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }));
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      if (needsCode) await verifyCode(code.trim());
      else await login({ email: formData.email, password: formData.password });

      const isAdmin = isAdminRole(authService.getStoredUser<{ role?: string }>()?.role);
      // FitDesk staff (trainer, reception, department roles) work in the admin area too.
      const fd = isAdmin ? null : await fitdeskApi.me().catch(() => null);
      const staff = isAdmin || (!!fd?.role && fd.role !== "member");
      const home = staff ? "/admin" : "/portal";
      // Only honour `from` when it belongs to the area this role can actually use.
      const dest = from && staff === from.startsWith("/admin") ? from : home;

      toast({ title: "Login Successful", description: "Welcome back!" });
      navigate(dest, { replace: true });
    } catch (error) {
      if (error instanceof TwoFactorRequired) {
        setNeedsCode(true);
        return;
      }
      const message =
        error instanceof ApiError
          ? error.message
          : "Invalid email or password";
      const wrongDetails = error instanceof ApiError && error.status === 401;
      toast({
        title: "Login Failed",
        description: wrongDetails && !needsCode
          ? `${message}. If you have just registered, you can sign in once our team approves your registration.`
          : message,
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="h-screen flex overflow-hidden">
      {/* Left Side - Form */}
      <div className="flex-1 flex items-center justify-center p-8 overflow-y-auto">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="w-full max-w-md"
        >
          <Link to="/" className="flex items-center gap-2 mb-8">
            <img
              src="/logo.svg"
              alt="takehealth Logo"
              className="h-20 object-contain rounded-xl"
            />
          </Link>

          <h1 className="font-serif text-3xl font-bold text-foreground mb-2">Welcome Back</h1>
          <p className="text-muted-foreground mb-8">
            Sign in to continue your wellness journey.
          </p>

          <form onSubmit={handleSubmit} className="space-y-6">
            {needsCode ? (
              <div className="space-y-2">
                <Label htmlFor="code">Code from your authenticator app</Label>
                <Input id="code" inputMode="text" autoComplete="one-time-code" autoFocus required value={code} onChange={(e) => setCode(e.target.value)} />
                <p className="text-sm text-muted-foreground">Lost your phone? Enter one of your backup codes instead.</p>
              </div>
            ) : (<>
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                placeholder="Enter your email"
                value={formData.email}
                onChange={handleChange}
                required
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                <Link
                  to="/forgot-password"
                  className="text-sm text-primary hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Enter your password"
                  value={formData.password}
                  onChange={handleChange}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            </>)}

            <Button type="submit" size="lg" className="w-full" disabled={isLoading}>
              {isLoading ? "Signing in..." : needsCode ? "Verify code" : "Sign In"}
            </Button>
          </form>
            <GoogleButton />

          <p className="text-center text-muted-foreground mt-8">
            Don't have an account?{" "}
            <Link to="/register" className="text-primary font-medium hover:underline">
              Create one
            </Link>
          </p>
        </motion.div>
      </div>

      {/* Right Side - Image */}
      <div className="hidden lg:block lg:w-1/2 relative overflow-hidden">
        <img
          src={loginImage}
          alt="Wellness"
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-primary/80" />
        <div className="absolute inset-0 flex items-center justify-center p-12">
          <div className="text-center text-white max-w-md">
            <h2 className="font-serif text-4xl font-bold mb-4">
              Move Better. Feel Better. Live Fully.
            </h2>
            <p className="text-white/90 text-lg">
              Access your personalized wellness dashboard, track your progress, and book
              sessions with just a few clicks.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Login;
