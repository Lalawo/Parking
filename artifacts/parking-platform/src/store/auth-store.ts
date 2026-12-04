import { create } from 'zustand';
import { User, UserRole } from '@workspace/api-client-react';
import { clearQueriesWhenAuthScopeChanges } from "@/query-client";

export const DEMO_ACCOUNTS = [
  {
    email: "superadmin@parkos.vn",
    role: "super_admin" as UserRole,
    name: "Nguyễn Quốc Bảo",
    title: "Giám Đốc Hệ Thống",
    avatar: "NQB",
    partnerId: null as number | null,
    parkingLotId: null as number | null,
    partnerName: undefined as string | undefined,
    lotName: undefined as string | undefined,
  },
  {
    email: "partner@vinparking.vn",
    role: "partner_admin" as UserRole,
    name: "Trần Thị Mai",
    title: "Giám Đốc VinParking JSC",
    avatar: "TTM",
    partnerId: 2 as number | null,
    parkingLotId: null as number | null,
    partnerName: "VinParking JSC",
    lotName: undefined as string | undefined,
  },
  {
    email: "lotadmin@vinparking.vn",
    role: "lot_admin" as UserRole,
    name: "Phạm Văn Đức",
    title: "Quản Lý Bãi Vincom Đống Đa",
    avatar: "PVD",
    partnerId: 2 as number | null,
    parkingLotId: 1 as number | null,
    partnerName: "VinParking JSC",
    lotName: "Vincom Đống Đa",
  },
  {
    email: "staff@vinparking.vn",
    role: "staff" as UserRole,
    name: "Lê Thị Hoa",
    title: "Nhân Viên Thu Ngân - Cổng A",
    avatar: "LTH",
    partnerId: 2 as number | null,
    parkingLotId: 1 as number | null,
    partnerName: "VinParking JSC",
    lotName: "Vincom Đống Đa",
  },
  {
    email: "tech@parkos.vn",
    role: "technical_admin" as UserRole,
    name: "Hoàng Minh Khoa",
    title: "Kỹ Thuật Viên Trưởng - IoT",
    avatar: "HMK",
    partnerId: null as number | null,
    parkingLotId: null as number | null,
    partnerName: undefined as string | undefined,
    lotName: undefined as string | undefined,
  },
];

export const ROLE_META: Record<string, { label: string; color: string; bg: string; border: string }> = {
  super_admin:      { label: "Super Admin Portal", color: "text-violet-400",  bg: "bg-violet-500/10",  border: "border-violet-500/30" },
  partner_admin:    { label: "Partner Portal", color: "text-blue-400",    bg: "bg-blue-500/10",    border: "border-blue-500/30" },
  lot_admin:        { label: "Site Admin Portal", color: "text-emerald-400", bg: "bg-emerald-500/10", border: "border-emerald-500/30" },
  staff:            { label: "Local Operator", color: "text-yellow-400",  bg: "bg-yellow-500/10",  border: "border-yellow-500/30" },
  technical_admin:  { label: "Local Admin & Setup", color: "text-orange-400", bg: "bg-orange-500/10", border: "border-orange-500/30" },
  support_noc:      { label: "Support & NOC", color: "text-cyan-400", bg: "bg-cyan-500/10", border: "border-cyan-500/30" },
  individual_customer: { label: "Khách hàng cá nhân", color: "text-teal-400", bg: "bg-teal-500/10", border: "border-teal-500/30" },
  business_customer_admin: { label: "Quản trị doanh nghiệp", color: "text-sky-400", bg: "bg-sky-500/10", border: "border-sky-500/30" },
};

export interface ExtendedUser extends User {
  title: string;
  avatar: string;
  partnerName?: string;
  lotName?: string;
  assignedInstallationIds?: number[];
}

interface AuthState {
  user: ExtendedUser | null;
  token: string | null;
  error: string | null;
  loginWithCredentials: (email: string, password: string, mfaCode?: string) => Promise<{ success: boolean; error?: string; role?: UserRole }>;
  loginAsTestRole: (role: UserRole) => Promise<{ success: boolean; error?: string }>;
  refreshCurrentUser: () => Promise<void>;
  logout: () => void;
  clearError: () => void;
}

const TOKEN_KEY = 'parkos_token';
const STORAGE_KEY = 'parkos_auth_user';
export const ACCOUNT_SCOPE_CHANGED_EVENT = "parkos:account-scope-changed";
export const ACCOUNT_SCOPE_STORAGE_KEY = "parkos_account_scope_changed";
export const EXPLICIT_LOGOUT_KEY = "parkos_explicit_logout";
let refreshInFlight: Promise<void> | null = null;

export function notifyAccountScopeChanged(userId: number) {
  const detail = { userId };
  window.dispatchEvent(new CustomEvent(ACCOUNT_SCOPE_CHANGED_EVENT, { detail }));
  try {
    localStorage.setItem(ACCOUNT_SCOPE_STORAGE_KEY, JSON.stringify({ ...detail, at: Date.now() }));
  } catch {}
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("parkos-account-scope");
    channel.postMessage(detail);
    channel.close();
  }
}

const enrichUser = (apiUser: any): ExtendedUser => {
  const account = DEMO_ACCOUNTS.find(a => a.email.toLowerCase() === apiUser.email.toLowerCase());
  return {
    ...apiUser,
    createdAt: apiUser.createdAt ?? new Date().toISOString(),
    title: account?.title ?? apiUser.role,
    avatar: account?.avatar ?? apiUser.name.split(' ').map((w: string) => w[0]).join('').slice(0, 3).toUpperCase(),
    partnerName: account?.partnerName,
    lotName: apiUser.role === "staff" ? undefined : account?.lotName,
  };
};

const loadPersistedUser = (): ExtendedUser | null => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ExtendedUser;
    if (!localStorage.getItem(TOKEN_KEY) || !parsed?.id || !parsed?.email || !parsed?.role) return null;
    return enrichUser(parsed);
  } catch {
    return null;
  }
};

const saveUser = (user: ExtendedUser | null) => {
  try {
    if (user) localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {}
};

export const useAuthStore = create<AuthState>((set, get) => ({
  user: loadPersistedUser(),
  token: localStorage.getItem(TOKEN_KEY),
  error: null,

  loginWithCredentials: async (email, password, mfaCode) => {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password, ...(mfaCode?.trim() ? { mfaCode: mfaCode.trim() } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error ?? "Email hoặc mật khẩu không đúng. Vui lòng thử lại.";
        set({ error: msg });
        return { success: false, error: msg };
      }
      localStorage.setItem(TOKEN_KEY, data.token);
      sessionStorage.removeItem(EXPLICIT_LOGOUT_KEY);
      const user = enrichUser(data.user);
      clearQueriesWhenAuthScopeChanges(get().user, get().token, user, data.token);
      saveUser(user);
      set({ user, token: data.token, error: null });
      return { success: true, role: data.user.role };
    } catch {
      const msg = "Không thể kết nối máy chủ. Vui lòng thử lại.";
      set({ error: msg });
      return { success: false, error: msg };
    }
  },

  loginAsTestRole: async (role) => {
    try {
      const res = await fetch("/api/auth/test-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error ?? "Không thể mở phiên kiểm thử portal.";
        set({ error: msg });
        return { success: false, error: msg };
      }
      localStorage.setItem(TOKEN_KEY, data.token);
      sessionStorage.removeItem(EXPLICIT_LOGOUT_KEY);
      const user = enrichUser(data.user);
      clearQueriesWhenAuthScopeChanges(get().user, get().token, user, data.token);
      saveUser(user);
      set({ user, token: data.token, error: null });
      return { success: true };
    } catch {
      const msg = "Không thể kết nối máy chủ kiểm thử.";
      set({ error: msg });
      return { success: false, error: msg };
    }
  },

  refreshCurrentUser: async () => {
    if (refreshInFlight) return refreshInFlight;
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) {
      clearQueriesWhenAuthScopeChanges(get().user, get().token, null, null);
      saveUser(null);
      set({ user: null, token: null });
      return;
    }
    refreshInFlight = (async () => {
      try {
        const response = await fetch("/api/auth/me", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (localStorage.getItem(TOKEN_KEY) !== token) return;
        if (response.status === 401 || response.status === 403) {
          clearQueriesWhenAuthScopeChanges(get().user, get().token, null, null);
          localStorage.removeItem(TOKEN_KEY);
          saveUser(null);
          set({ user: null, token: null, error: null });
          return;
        }
        if (!response.ok) return;
        const apiUser = await response.json();
        if (localStorage.getItem(TOKEN_KEY) !== token) return;
        const user = enrichUser(apiUser);
        clearQueriesWhenAuthScopeChanges(get().user, get().token, user, token);
        saveUser(user);
        set({ user, token });
      } catch {
        // Keep the last verified profile during temporary network failures.
      }
    })();
    try {
      await refreshInFlight;
    } finally {
      refreshInFlight = null;
    }
  },

  logout: () => {
    clearQueriesWhenAuthScopeChanges(get().user, get().token, null, null);
    const token = localStorage.getItem(TOKEN_KEY);
    sessionStorage.setItem(EXPLICIT_LOGOUT_KEY, "1");
    localStorage.removeItem(TOKEN_KEY);
    saveUser(null);
    set({ user: null, token: null, error: null });
    if (token) {
      void fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
  },

  clearError: () => set({ error: null }),
}));
