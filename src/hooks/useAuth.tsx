import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from "react";
import { User, LoginCredentials, RegisterData, isAdminRole } from "@/services/types";
import { authService } from "@/services/authService";

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (credentials: LoginCredentials) => Promise<void>;
  register: (data: RegisterData) => Promise<void>;
  logout: () => Promise<void>;
  verifyCode: (code: string) => Promise<void>;
  isAdmin: boolean;
  isClient: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  // Set once someone signs in or out, so a slower check of the old session is ignored.
  const sessionChanged = useRef(false);

  useEffect(() => {
    // Restore session from localStorage on mount.
    // Accept user-only (Better Auth cookie mode returns token: null).
    const storedAuth = authService.getStoredAuth();
    if (storedAuth.user) {
      setUser(storedAuth.user as User);
      // The saved copy can be out of date (signed out elsewhere, role changed), so ask
      // the server too. This happens in the background because it may be waking up.
      authService
        .getCurrentUser()
        .then((current) => {
          if (sessionChanged.current) return;
          if (current) authService.storeAuthData({ user: current });
          else authService.clearStoredAuth();
          setUser(current as unknown as User | null);
        })
        .catch(() => {
          // Offline or server down: keep the saved user. The server still guards all data.
        });
    }
    setIsLoading(false);
  }, []);

  const login = async (credentials: LoginCredentials) => {
    sessionChanged.current = true;
    setIsLoading(true);
    try {
      const response = await authService.login(credentials);
      authService.storeAuthData(response);
      setUser((response.user as unknown) as User);
    } finally {
      setIsLoading(false);
    }
  };

  const verifyCode = async (code: string) => {
    const response = await authService.verifyCode(code);
    setUser((response.user as unknown) as User);
  };

  const register = async (data: RegisterData) => {
    setIsLoading(true);
    try {
      const response = await authService.register({
        name: `${data.firstName} ${data.lastName}`.trim(),
        email: data.email,
        password: data.password,
      });
      authService.storeAuthData(response);
      setUser((response.user as unknown) as User);
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async () => {
    sessionChanged.current = true;
    setIsLoading(true);
    try {
      await authService.logout();
    } finally {
      setUser(null);
      setIsLoading(false);
    }
  };

  const value: AuthContextType = {
    user,
    isLoading,
    isAuthenticated: !!user,
    login,
    register,
    logout,
    verifyCode,
    isAdmin: isAdminRole(user?.role),
    isClient: !!user && !isAdminRole(user.role),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
