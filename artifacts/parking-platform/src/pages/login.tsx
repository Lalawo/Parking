import { useState } from "react";
import { useAuthStore } from "@/store/auth-store";
import { PORTAL_HOME } from "@/store/portal-routes";
import { clearSiteAdminReturnTo, consumeSiteAdminReturnTo } from "@/lib/site-admin-return-to";
import { Link, useLocation } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowUpRight, Building2, Car, Eye, EyeOff, Map, Users, Settings, AlertCircle, LogIn, Wrench
} from "lucide-react";

const PORTALS = [
  { name: "Super Admin Portal", role: "Quản trị nền tảng", key: "super_admin", icon: Settings },
  { name: "Partner Portal", role: "Đối tác", key: "partner_admin", icon: Building2 },
  { name: "Site Admin Portal", role: "Quản trị bãi", key: "lot_admin", icon: Map },
  { name: "Local Operator", role: "Nhân viên vận hành", key: "staff", icon: Users },
  { name: "Local Admin & Setup", role: "Kỹ thuật & thiết lập", key: "technical_admin", icon: Wrench },
  { name: "Customer Portal", role: "Khách hàng cá nhân", key: "individual_customer", icon: Car },
  { name: "Business Customer Portal", role: "Quản trị doanh nghiệp", key: "business_customer_admin", icon: Building2 },
] as const;

function PortalLinks({ compact = false }: { compact?: boolean }) {
  const requestedPortal = new URLSearchParams(window.location.search).get("portal");
  const [, setLocation] = useLocation();
  const { loginAsTestRole, error, clearError } = useAuthStore();
  const [openingRole, setOpeningRole] = useState<string | null>(null);

  const openTestPortal = async (role: typeof PORTALS[number]["key"]) => {
    setOpeningRole(role);
    clearError();
    clearSiteAdminReturnTo();
    const result = await loginAsTestRole(role as "super_admin" | "partner_admin" | "lot_admin" | "staff" | "technical_admin");
    setOpeningRole(null);
    if (result.success) setLocation(PORTAL_HOME[role]);
  };

  return (
    <div className={compact ? "mb-5 lg:hidden" : "mb-10 hidden lg:block"}>
      <p className="mb-2 text-xs font-semibold text-muted-foreground">
        {compact ? "Chọn portal" : "Chọn portal để đăng nhập"}
      </p>
      <div className={`grid grid-cols-2 gap-2 ${compact ? "sm:grid-cols-3" : ""}`} aria-label="Năm portal ParkOS">
        {PORTALS.map(portal => {
          const Icon = portal.icon;
          const selected = requestedPortal === portal.key;
          const content = (
            <>
              <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="min-w-0 flex-1 text-left">
                <span className="block truncate text-xs font-bold text-foreground">{portal.name}</span>
                {!compact && <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{portal.role}</span>}
                {import.meta.env.DEV && <span className="mt-0.5 block text-[10px] text-primary">Vào thử portal</span>}
              </span>
              {openingRole === portal.key
                ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-primary border-t-transparent" aria-label="Đang mở portal" />
                : <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" aria-hidden="true" />}
            </>
          );
          const className = `group flex w-full items-center gap-2 rounded-xl border px-3 py-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
            selected
              ? "border-primary/60 bg-primary/10"
              : "border-border bg-card hover:border-primary/50 hover:bg-primary/5"
          }`;

          return import.meta.env.DEV && !["individual_customer", "business_customer_admin"].includes(portal.key) ? (
            <button
              key={portal.key}
              type="button"
              onClick={() => void openTestPortal(portal.key)}
              disabled={openingRole !== null}
              data-testid={`button-test-portal-${compact ? "mobile-" : ""}${portal.key}`}
              aria-current={selected ? "page" : undefined}
              className={`${className} disabled:cursor-wait disabled:opacity-60`}
            >
              {content}
            </button>
          ) : (
            <Link
              key={portal.key}
              href={PORTAL_HOME[portal.key]}
              data-testid={`link-portal-${compact ? "mobile-" : ""}${portal.key}`}
              aria-current={selected ? "page" : undefined}
              className={className}
            >
              {content}
            </Link>
          );
        })}
      </div>
      {import.meta.env.DEV && error && (
        <p role="alert" className="mt-2 text-xs text-red-400">{error}</p>
      )}
    </div>
  );
}

export default function Login() {
  const { loginWithCredentials, error, clearError } = useAuthStore();
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const selectedPortal = PORTALS.find(
    portal => portal.key === new URLSearchParams(window.location.search).get("portal"),
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;
    setLoading(true);
    const result = await loginWithCredentials(email, password, mfaCode);
    setLoading(false);
    if (result.success && result.role) {
      const returnTo = consumeSiteAdminReturnTo(result.role);
      setLocation(returnTo ?? PORTAL_HOME[result.role] ?? "/");
    }
  };

  return (
    <div className="min-h-screen w-full flex bg-background relative overflow-hidden">
      {/* Animated background */}
      <div className="absolute inset-0 z-0 overflow-hidden">
        <div className="absolute -top-40 -right-40 w-[600px] h-[600px] rounded-full bg-primary/5 blur-3xl" />
        <div className="absolute -bottom-40 -left-40 w-[500px] h-[500px] rounded-full bg-violet-500/5 blur-3xl" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[800px] rounded-full bg-blue-500/3 blur-3xl" />
        {/* Grid lines */}
        <div className="absolute inset-0 opacity-[0.03]" style={{backgroundImage:"linear-gradient(hsl(var(--primary)) 1px, transparent 1px),linear-gradient(90deg, hsl(var(--primary)) 1px, transparent 1px)",backgroundSize:"60px 60px"}} />
      </div>

      <div className="w-full flex items-center justify-center z-10 px-4 py-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">

          {/* ── Left: Branding ───────────────────────────────────────────── */}
          <motion.div initial={{opacity:0,x:-30}} animate={{opacity:1,x:0}} transition={{duration:0.6,ease:"easeOut"}} className="hidden lg:flex flex-col">
            <div className="flex items-center mb-10">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-primary to-violet-600 flex items-center justify-center mr-4 shadow-2xl shadow-primary/25">
                <Car className="text-white w-8 h-8" />
              </div>
              <span className="font-display font-black text-5xl tracking-tight text-foreground">ParkOS</span>
            </div>

            <h1 className="text-4xl font-display font-bold mb-4 text-foreground leading-tight">
              Nền tảng quản lý<br />
              <span className="text-primary">bãi đỗ xe</span> thông minh
            </h1>
            <p className="text-lg text-muted-foreground mb-10 leading-relaxed">
              Nền tảng quản lý nhiều bãi xe, với các chức năng được sắp xếp theo vai trò quản trị, đối tác, bãi xe, vận hành và kỹ thuật.
            </p>

            <PortalLinks />
          </motion.div>

          {/* ── Right: Login Form ─────────────────────────────────────────── */}
          <motion.div initial={{opacity:0,x:30}} animate={{opacity:1,x:0}} transition={{duration:0.6,ease:"easeOut",delay:0.1}}>
            {/* Mobile logo */}
            <div className="flex items-center mb-8 lg:hidden">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-primary to-violet-600 flex items-center justify-center mr-3">
                <Car className="text-white w-6 h-6" />
              </div>
              <span className="font-display font-black text-3xl tracking-tight text-foreground">ParkOS</span>
            </div>
            <PortalLinks compact />

            <div className="bg-card border border-border rounded-3xl p-8 shadow-2xl">
              <div className="mb-7">
                <h2 className="text-2xl font-display font-black text-foreground mb-1">Đăng Nhập</h2>
                <p className="text-sm text-muted-foreground">
                  {selectedPortal
                    ? `Đăng nhập để vào ${selectedPortal.name}`
                    : "Nhập thông tin tài khoản để truy cập hệ thống"}
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                {/* Email */}
                <div>
                  <label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase tracking-wider">Email</label>
                  <input
                    type="email"
                    value={email}
                    onChange={e => { setEmail(e.target.value); clearError(); }}
                    placeholder="email@parkos.vn"
                    autoComplete="email"
                    className="w-full px-4 py-3 bg-secondary border border-border rounded-xl text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/15 transition-all"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase tracking-wider">Mã MFA / mã khôi phục (nếu đã bật)</label>
                  <input
                    value={mfaCode}
                    onChange={(e) => { setMfaCode(e.target.value); clearError(); }}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={32}
                    placeholder="Mã 6 số hoặc mã khôi phục"
                    className="w-full px-4 py-3 bg-secondary border border-border rounded-xl text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/15 transition-all"
                  />
                </div>

                {/* Password */}
                <div>
                  <label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase tracking-wider">Mật Khẩu</label>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={e => { setPassword(e.target.value); clearError(); }}
                      placeholder="••••••••••"
                      autoComplete="current-password"
                      className="w-full px-4 py-3 pr-12 bg-secondary border border-border rounded-xl text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/15 transition-all"
                      required
                    />
                    <button type="button" onClick={() => setShowPassword(s => !s)}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors p-0.5">
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* Error */}
                <AnimatePresence>
                  {error && (
                    <motion.div initial={{opacity:0,y:-8}} animate={{opacity:1,y:0}} exit={{opacity:0,y:-8}}
                      className="flex items-center gap-2 bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 text-sm text-red-400">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      {error}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Submit */}
                <button type="submit" disabled={loading || !email || !password}
                  className="w-full py-3.5 bg-primary hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl font-bold text-sm transition-all shadow-lg shadow-primary/25 flex items-center justify-center gap-2">
                  {loading ? (
                    <>
                      <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                      </svg>
                      Đang xác thực...
                    </>
                  ) : (
                    <><LogIn className="w-4 h-4" />Đăng Nhập</>
                  )}
                </button>
              </form>

              <p className="text-center text-[10px] text-muted-foreground mt-5">
                Đăng nhập bằng tài khoản được cấp bởi quản trị viên.
              </p>
              <p className="mt-3 text-center text-xs text-muted-foreground">
                Muốn xem giao diện trước?{" "}
                <Link href="/demo" className="font-semibold text-primary hover:underline">Xem demo công khai</Link>
              </p>
            </div>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
