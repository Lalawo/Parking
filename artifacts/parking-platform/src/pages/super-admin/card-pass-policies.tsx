import { useEffect, useState } from "react";
import { ClipboardCheck, RefreshCw } from "lucide-react";
import { VehicleCardPolicySettings } from "./tickets";
import { useAuthStore } from "@/store/auth-store";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
type Lot = { id: number; name: string; city?: string | null };

export default function SuperAdminCardPassPolicies() {
  const token = useAuthStore((state) => state.token);
  const [lots, setLots] = useState<Lot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    if (!token) {
      setLoading(false);
      setError("Phiên đăng nhập đã hết hạn.");
      return () => { active = false; };
    }
    void fetch(`${API}/api/parking-lots`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    }).then(async (response) => {
      const body = await response.json();
      if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được danh sách bãi xe.");
      if (active) setLots(body.map((lot) => ({ id: Number(lot.id), name: String(lot.name), city: lot.city ?? null })));
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : "Không tải được danh sách bãi xe.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, reload]);

  return <div className="space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[.15em] text-emerald-700">CARD & PASS · TOÀN MẠNG LƯỚI</p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-black"><ClipboardCheck className="h-6 w-6 text-primary" />Chính sách cấp phát & quy tắc truy cập</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Quản lý phí, kỳ hạn, số xe, bãi/khu vực được phép và trạng thái áp dụng. Quy tắc được lưu chung để các bãi dùng khi cấp mới hoặc gia hạn vé tháng.</p>
      </div>
      <button type="button" onClick={() => setReload((value) => value + 1)} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50">
        <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />Tải lại bãi xe
      </button>
    </header>
    <section className="grid gap-3 sm:grid-cols-3">
      <article className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Bãi trong danh mục</p><p className="mt-1 text-2xl font-bold">{loading ? "…" : lots.length}</p></article>
      <article className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Phạm vi trống</p><p className="mt-1 text-sm font-semibold">Áp dụng mọi bãi / mọi khu</p></article>
      <article className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Quyền chỉnh sửa</p><p className="mt-1 text-sm font-semibold">Super Admin · có ghi vết</p></article>
    </section>
    {loading && <p role="status" className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">Đang tải bãi xe để cấu hình phạm vi…</p>}
    {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
      <span>{error}</span><button type="button" onClick={() => setReload((value) => value + 1)} className="font-semibold underline">Thử lại</button>
    </div>}
    {!loading && !error && token && <VehicleCardPolicySettings key={reload} token={token} lots={lots.map((lot) => ({ ...lot, city: lot.city ?? "" }))} />}
  </div>;
}
