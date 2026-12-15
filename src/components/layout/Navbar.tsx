import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Menu, X } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";

const navLinks = [
  { label: "Home", href: "/" },
  { label: "About", href: "/about" },
  { label: "Services", href: "/services" },
  { label: "Health360+", href: "/health360" },
  { label: "News & Events", href: "/news" },
  { label: "Contact", href: "/contact" },
];

export function Navbar() {
  const [isOpen, setIsOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, isAdmin, logout } = useAuth();
  const dashboardHref = isAdmin ? "/admin" : "/portal";

  const handleSignOut = async () => {
    setIsOpen(false);
    try {
      await logout();
    } finally {
      navigate("/");
    }
  };

  const isActive = (href: string) => {
    if (href === "/") return location.pathname === "/";
    return location.pathname.startsWith(href);
  };

  return (
    <header
      className="fixed top-0 left-0 right-0 z-50 bg-white shadow-lg shadow-emerald-900/20"
    >
      <div className="container mx-auto px-4 md:px-8">
        <nav className="flex items-center justify-between h-[72px]">
          {/* Logo */}
          <Link to="/" className="flex items-center gap-2">
            <img
              src="/logo.svg"
              alt="takehealth Logo"
              className="h-12 w-auto object-contain rounded-xl"
            />
          </Link>

          {/* Desktop Navigation */}
          <div className="hidden lg:flex items-center gap-1">
            {navLinks.map((link) => (
              <Link
                key={link.label}
                to={link.href}
                className={`px-4 py-2 rounded-lg font-medium transition-all duration-200 hover:text-gray-900 ${
                  isActive(link.href)
                    ? "bg-gray-200 text-gray-900"
                    : "text-gray-800 hover:bg-gray-100"
                }`}
              >
                {link.label}
              </Link>
            ))}
          </div>

          {/* CTA Buttons */}
          <div className="hidden lg:flex items-center gap-3">
            {isAuthenticated ? (
              <>
                <Button
                  asChild
                  className="bg-[#7FB25A] hover:bg-[#6a9f4b] text-white border-0"
                >
                  <Link to={dashboardHref}>My Dashboard</Link>
                </Button>
                <Button
                  variant="ghost"
                  onClick={handleSignOut}
                  className="text-gray-800 hover:bg-gray-100 hover:text-gray-900"
                >
                  Sign Out
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="ghost"
                  asChild
                  className="text-gray-800 hover:bg-gray-100 hover:text-gray-900"
                >
                  <Link to="/login">Sign In</Link>
                </Button>
                <Button
                  asChild
                  className="bg-[#7FB25A] hover:bg-[#6a9f4b] text-white border-0"
                >
                  <Link to="/get-started">Get Started</Link>
                </Button>
              </>
            )}
          </div>

          {/* Mobile Menu Toggle */}
          <button
            className="lg:hidden p-2 text-gray-800"
            onClick={() => setIsOpen(!isOpen)}
            aria-label="Toggle menu"
          >
            {isOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </nav>
      </div>

      {/* Mobile Menu */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="lg:hidden bg-white border-t border-gray-200"
          >
            <div className="container mx-auto px-4 py-6 space-y-4">
              {navLinks.map((link) => (
                <Link
                  key={link.label}
                  to={link.href}
                  onClick={() => setIsOpen(false)}
                  className={`block py-3 font-medium transition-colors ${
                    isActive(link.href)
                      ? "text-gray-900 font-bold"
                      : "text-gray-800 hover:text-gray-900"
                  }`}
                >
                  {link.label}
                </Link>
              ))}
              <div className="pt-4 space-y-3 border-t border-gray-200">
                {isAuthenticated ? (
                  <>
                    <Button
                      className="w-full bg-[#7FB25A] hover:bg-[#6a9f4b] text-white"
                      asChild
                    >
                      <Link to={dashboardHref} onClick={() => setIsOpen(false)}>
                        My Dashboard
                      </Link>
                    </Button>
                    <Button
                      variant="outline"
                      className="w-full border-gray-300 text-gray-800 hover:bg-gray-100"
                      onClick={handleSignOut}
                    >
                      Sign Out
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      className="w-full border-gray-300 text-gray-800 hover:bg-gray-100"
                      asChild
                    >
                      <Link to="/login" onClick={() => setIsOpen(false)}>
                        Sign In
                      </Link>
                    </Button>
                    <Button
                      className="w-full bg-[#7FB25A] hover:bg-[#6a9f4b] text-white"
                      asChild
                    >
                      <Link to="/get-started" onClick={() => setIsOpen(false)}>
                        Get Started
                      </Link>
                    </Button>
                  </>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
