"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { clearToken, getToken, setToken } from "@/lib/api/client";
import { authApi } from "@/lib/api/modules";
import type { AuthUser, UserRole } from "@/lib/api/types";

export function getDefaultRouteForRole(role: UserRole): string {
  if (role === "admin" || role === "reviewer") {
    return "/admin";
  }
  return "/dashboard";
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<AuthUser>;
  register: (name: string, email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  login: async () => ({ id: 0, email: "", name: "", role: "candidate" }),
  register: async () => ({ id: 0, email: "", name: "", role: "candidate" }),
  logout: async () => {},
  refreshUser: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  const refreshUser = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const me = await authApi.me();
      setUser(me);
    } catch {
      clearToken();
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const login = async (email: string, password: string, rememberMe = true): Promise<AuthUser> => {
    const res = await authApi.login({ email, password, remember_me: rememberMe });
    setToken(res.access_token, rememberMe);
    const me = await authApi.me();
    setUser(me);
    router.push(getDefaultRouteForRole(me.role));
    return me;
  };

  const register = async (name: string, email: string, password: string): Promise<AuthUser> => {
    await authApi.register({ name, email, password });
    return login(email, password, true);
  };

  const logout = async () => {
    try {
      if (getToken()) {
        await authApi.logout();
      }
    } catch {
      // ignore network error on logout
    } finally {
      clearToken();
      setUser(null);
      router.push("/login");
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
