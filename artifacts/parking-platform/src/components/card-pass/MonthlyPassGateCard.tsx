import { useEffect, useRef, useState } from "react";
import { BadgeCheck, CreditCard, Loader2, ShieldAlert, Ticket } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

export type MonthlyPassCheck = {
  found: boolean;
  allowed: boolean;
  code: string;
  message: string;
  paymentWarning: string | null;
  pass: null | {
    id: number;
    ticketNumber: string;
    plateNumber: string;
    vehicleType: string;
    ownerName: string | null;
    cardNumber: string | null;
    rfid: string | null;
    zone: string | null;
    startsAt: string | null;
    expiresAt: string | null;
    membershipStatus: string | null;
    paymentStatus: string;
    policyName: string | null;
    daysLeft: number | null;
  };
};

const API = import.meta.env.VITE_API_BASE_URL ?? "";
const dateVi = (value: string | null) => value ? value.split("-").reverse().join("/") : "—";

export async function fetchMonthlyPassCheck(token: string, lotId: number, query: { plate?: string; credential?: string }): Promise<MonthlyPassCheck> {
  const params = new URLSearchParams({ lotId: String(lotId) });
  if (query.plate) params.set("plate", query.plate);
  if (query.credential) params.set("credential", query.credential);
  const response = await fetch(`${API}/api/parking-sessions/pass-check?${params}`, {
    headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "Không kiểm tra được vé tháng.");
  return body as MonthlyPassCheck;
}

/** Result box for a monthly pass check: green when the vehicle rides free, red when the pass is blocked. */
export function MonthlyPassResult({ check, dark = false }: { check: MonthlyPassCheck; dark?: boolean }) {
  const muted = dark ? "text-white/60" : "text-muted-foreground";
  if (!check.found && check.code === "not_found") {
    return <div className={`rounded-xl border px-3 py-2 text-xs ${dark ? "border-white/10 text-white/60" : "bg-muted/40 text-muted-foreground"}`} data-testid="monthly-pass-none">
      <Ticket className="mr-1 inline h-3.5 w-3.5" />{check.message} Xe tính phí theo lượt.
    </div>;
  }
  const pass = check.pass;
  return <div data-testid={check.allowed ? "monthly-pass-valid" : "monthly-pass-denied"} className={`rounded-xl border px-3 py-2 text-sm ${check.allowed
    ? dark ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-100" : "border-emerald-300 bg-emerald-50 text-emerald-900"
    : dark ? "border-red-400/40 bg-red-500/10 text-red-100" : "border-red-300 bg-red-50 text-red-900"}`}>
    <div className="flex items-center gap-2 font-bold">
      {check.allowed ? <BadgeCheck className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
      {check.allowed ? "VÉ THÁNG HỢP LỆ · MIỄN PHÍ" : "VÉ THÁNG KHÔNG DÙNG ĐƯỢC"}
    </div>
    <p className="mt-1 text-xs">{check.message}</p>
    {pass && <p className={`mt-1 text-xs ${muted}`}>
      {pass.plateNumber} · {pass.ticketNumber}{pass.policyName ? ` · ${pass.policyName}` : ""}{pass.ownerName ? ` · ${pass.ownerName}` : ""}
      {" · "}Hiệu lực {dateVi(pass.startsAt)} – {dateVi(pass.expiresAt)}
      {check.allowed && pass.daysLeft !== null && pass.daysLeft <= 7 ? ` · còn ${pass.daysLeft} ngày, nhắc khách gia hạn` : ""}
      {pass.cardNumber ? ` · Thẻ ${pass.cardNumber}` : ""}
    </p>}
    {check.paymentWarning && <p className="mt-1 text-xs font-semibold text-amber-600">{check.paymentWarning}</p>}
  </div>;
}

/**
 * Gate panel for the entry screen: checks the plate in view automatically, and lets the
 * operator tap or type a card/RFID to find the vehicle's monthly pass.
 */
export function MonthlyPassGateCard({ lotId, plate, onUsePlate }: {
  lotId: number | null;
  plate: string;
  onUsePlate?: (plate: string, vehicleType: string) => void;
}) {
  const token = useAuthStore((state) => state.token);
  const [check, setCheck] = useState<MonthlyPassCheck | null>(null);
  const [credential, setCredential] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [byCard, setByCard] = useState(false);
  const lastPlate = useRef("");

  useEffect(() => {
    const normalized = plate.trim().toUpperCase();
    if (!token || !lotId || normalized.length < 5) { if (!byCard) setCheck(null); return; }
    if (normalized === lastPlate.current) return;
    const timer = window.setTimeout(() => {
      lastPlate.current = normalized;
      setBusy(true); setError(""); setByCard(false);
      fetchMonthlyPassCheck(token, lotId, { plate: normalized })
        .then(setCheck)
        .catch((cause) => { setCheck(null); setError(cause instanceof Error ? cause.message : "Không kiểm tra được vé tháng."); })
        .finally(() => setBusy(false));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [plate, lotId, token]);

  const checkCard = async () => {
    const value = credential.trim();
    if (!token || !lotId || value.length < 2) return;
    setBusy(true); setError(""); setByCard(true);
    try {
      const result = await fetchMonthlyPassCheck(token, lotId, { credential: value });
      setCheck(result);
    } catch (cause) {
      setCheck(null); setError(cause instanceof Error ? cause.message : "Không kiểm tra được thẻ.");
    } finally { setBusy(false); }
  };

  if (!lotId) return null;
  return <section className="rounded-2xl border bg-card p-4" data-testid="monthly-pass-gate">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-bold"><CreditCard className="h-4 w-4 text-primary" />Vé tháng và thẻ</h3>
      {busy && <span className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Đang kiểm tra…</span>}
    </div>
    <div className="mt-3 flex flex-wrap gap-2">
      <input
        aria-label="Quẹt hoặc nhập số thẻ / RFID"
        data-testid="input-gate-credential"
        value={credential}
        onChange={(event) => setCredential(event.target.value.toUpperCase())}
        onKeyDown={(event) => { if (event.key === "Enter") void checkCard(); }}
        placeholder="Quẹt thẻ hoặc nhập số thẻ / RFID rồi nhấn Enter"
        className="min-w-56 flex-1 rounded-lg border bg-background px-3 py-2 font-mono text-sm"
      />
      <button type="button" onClick={() => void checkCard()} disabled={busy || credential.trim().length < 2} className="rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50">Kiểm tra thẻ</button>
    </div>
    <div className="mt-3 space-y-2">
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {check && <MonthlyPassResult check={check} />}
      {check?.found && byCard && check.pass && onUsePlate && check.pass.plateNumber !== plate.trim().toUpperCase() && (
        <button type="button" data-testid="use-pass-plate" onClick={() => { lastPlate.current = check.pass!.plateNumber; onUsePlate(check.pass!.plateNumber, check.pass!.vehicleType); }}
          className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground">
          Dùng biển số {check.pass.plateNumber} cho lượt vào này
        </button>
      )}
      {!check && !error && !busy && <p className="text-xs text-muted-foreground">Biển số đang xử lý sẽ được tự kiểm tra vé tháng. Xe có vé tháng hợp lệ được miễn phí khi ra.</p>}
    </div>
  </section>;
}
