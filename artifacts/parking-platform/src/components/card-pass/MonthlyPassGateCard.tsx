import { useEffect, useRef, useState } from "react";
import { BadgeCheck, CreditCard, Loader2, ShieldAlert, ShieldQuestion, Ticket } from "lucide-react";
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

/** Lost or destroyed cards and blacklisted vehicles can never be let through by hand (the server refuses it too). */
const overridable = (verdict: CardVerdict) =>
  !["LOST", "DESTROYED"].includes(verdict.card?.status ?? "") && verdict.reasonCode !== "VEHICLE_BLACKLISTED";

/** Verdict of the card access engine for a card read at the lane (cards of the card module: visitor, single use, resident…). */
export type CardVerdict = {
  eventId: string | null;
  recorded: boolean;
  decision: "GRANTED" | "DENIED" | "PENDING_REVIEW" | string;
  decisionLabel: string;
  reasonCode: string;
  reasonLabel: string;
  message: string;
  coversParkingFee?: boolean;
  card: null | { cardCode: string; status?: string; statusLabel: string; productName: string | null; cardTypeName: string | null };
  entitlement: null | { entitlementCode: string; typeLabel: string; validFrom: string; validTo: string | null; coversParkingFee: boolean; plates: string[]; maxUses: number | null; usedCount: number };
  legacyPass: null | { ticketNumber: string; plateNumber: string };
  holder: null | { name: string; phone: string | null };
  allowedPlates?: string[];
  warnings?: string[];
};

/** A card the operator read at the lane and the engine let through: recorded with the visit when the operator confirms it. */
export type GateCard = { credential: string; verdict: CardVerdict };

export async function verifyGateCard(token: string, body: {
  lotId: number; laneKey?: string | null; direction: "ENTRY" | "EXIT" | "LOOKUP"; credential: string;
  plateNumber?: string; vehicleType?: string; record?: boolean; eventId?: string;
}): Promise<CardVerdict> {
  const response = await fetch(`${API}/api/cards/access/verify`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, laneKey: body.laneKey || undefined, plateNumber: body.plateNumber || undefined, credentialType: "RFID" }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? "Không kiểm tra được thẻ.");
  return result as CardVerdict;
}

const dateTimeVi = (value: string | null) => value ? new Date(value).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "không thời hạn";

/** Result box for a card of the card module: green when it may pass, amber when staff must check, red when refused. */
export function CardVerdictResult({ verdict }: { verdict: CardVerdict }) {
  const granted = verdict.decision === "GRANTED";
  const review = verdict.decision === "PENDING_REVIEW";
  const tone = granted ? "border-emerald-300 bg-emerald-50 text-emerald-900" : review ? "border-amber-300 bg-amber-50 text-amber-950" : "border-red-300 bg-red-50 text-red-900";
  const ent = verdict.entitlement;
  const free = verdict.coversParkingFee ?? ent?.coversParkingFee ?? false;
  return <div data-testid={granted ? "gate-card-granted" : review ? "gate-card-review" : "gate-card-denied"} className={`rounded-xl border px-3 py-2 text-sm ${tone}`}>
    <div className="flex items-center gap-2 font-bold">
      {granted ? <BadgeCheck className="h-4 w-4" /> : review ? <ShieldQuestion className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
      {granted ? `THẺ HỢP LỆ${free ? " · MIỄN PHÍ GỬI XE" : ""}` : review ? "THẺ CẦN NHÂN VIÊN KIỂM TRA" : "THẺ KHÔNG ĐƯỢC QUA"}
    </div>
    <p className="mt-1 text-xs">{granted ? verdict.message || verdict.decisionLabel : `${verdict.reasonLabel}${verdict.message && verdict.message !== verdict.reasonLabel ? `: ${verdict.message}` : ""}`}</p>
    <p className="mt-1 text-xs opacity-80">
      {verdict.card ? `Thẻ ${verdict.card.cardCode}${verdict.card.productName ? ` · ${verdict.card.productName}` : ""} · ${verdict.card.statusLabel}` : "Thẻ chưa có trong kho"}
      {verdict.holder ? ` · ${verdict.holder.name}` : ""}
      {ent ? ` · ${ent.typeLabel} đến ${dateTimeVi(ent.validTo)}` : ""}
      {ent?.maxUses ? ` · đã dùng ${ent.usedCount}/${ent.maxUses} lượt` : ""}
    </p>
    {verdict.warnings?.map((warning) => <p key={warning} className="mt-1 text-xs font-semibold text-amber-700">{warning}</p>)}
  </div>;
}

/**
 * Gate panel for the entry and exit screens: checks the plate in view for a monthly pass, and lets the operator
 * tap or type a card/RFID. A monthly pass card is shown as such; any other card is checked by the card access engine.
 */
export function MonthlyPassGateCard({ lotId, plate, onUsePlate, direction = "entry", laneKey = null, vehicleType, autoCheckPlate = true, resetKey, onCardChange }: {
  lotId: number | null;
  plate: string;
  onUsePlate?: (plate: string, vehicleType: string) => void;
  direction?: "entry" | "exit";
  laneKey?: string | null;
  vehicleType?: string;
  /** The entry screen checks every plate for a monthly pass; the exit screen already does it in the price quote. */
  autoCheckPlate?: boolean;
  /** Changing it clears the card that was read (next vehicle). */
  resetKey?: number;
  /** The card read at the lane when the engine lets it through, or null. */
  onCardChange?: (card: GateCard | null) => void;
}) {
  const token = useAuthStore((state) => state.token);
  const [check, setCheck] = useState<MonthlyPassCheck | null>(null);
  const [verdict, setVerdict] = useState<CardVerdict | null>(null);
  const [credential, setCredential] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [byCard, setByCard] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [overridden, setOverridden] = useState("");
  const lastPlate = useRef("");
  const onCardChangeRef = useRef(onCardChange);
  onCardChangeRef.current = onCardChange;

  useEffect(() => {
    setCheck(null); setVerdict(null); setCredential(""); setError(""); setByCard(false); setOverrideReason(""); setOverridden(""); lastPlate.current = "";
    onCardChangeRef.current?.(null);
  }, [resetKey]);

  useEffect(() => {
    if (!autoCheckPlate) return;
    const normalized = plate.trim().toUpperCase();
    if (!token || !lotId || normalized.length < 5) { if (!byCard) setCheck(null); return; }
    if (normalized === lastPlate.current) return;
    const timer = window.setTimeout(() => {
      lastPlate.current = normalized;
      // A card already read stays with this vehicle: typing its plate must not drop it.
      setBusy(true); setError(""); setByCard(false);
      fetchMonthlyPassCheck(token, lotId, { plate: normalized })
        .then(setCheck)
        .catch((cause) => { setCheck(null); setError(cause instanceof Error ? cause.message : "Không kiểm tra được vé tháng."); })
        .finally(() => setBusy(false));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [plate, lotId, token, autoCheckPlate]);

  const checkCard = async () => {
    const value = credential.trim();
    if (!token || !lotId || value.length < 2) return;
    setBusy(true); setError(""); setByCard(true); setVerdict(null); setOverrideReason(""); setOverridden("");
    onCardChangeRef.current?.(null);
    try {
      const request = {
        lotId, laneKey, direction: direction === "entry" ? "ENTRY" as const : "EXIT" as const, credential: value,
        plateNumber: plate.trim().toUpperCase().length >= 5 ? plate.trim().toUpperCase() : undefined, vehicleType,
      };
      const result = await fetchMonthlyPassCheck(token, lotId, { credential: value });
      if (result.found) {
        setCheck(result);
        // A monthly pass card that is also in the card module is recorded with the visit, so it shows in the access history.
        if (result.allowed) {
          const card = await verifyGateCard(token, { ...request, record: false }).catch(() => null);
          if (card?.decision === "GRANTED") onCardChangeRef.current?.({ credential: value, verdict: card });
        }
        return;
      }
      // Not a monthly pass: ask the card access engine (visitor, single use, resident, employee… cards).
      setCheck(null);
      const card = await verifyGateCard(token, { ...request, record: false });
      if (card.decision === "GRANTED") {
        setVerdict(card);
        onCardChangeRef.current?.({ credential: value, verdict: card });
        return;
      }
      // A refused or doubtful read is logged at once: it shows under "Lượt bị từ chối" and can be let through with a reason.
      const logged = await verifyGateCard(token, { ...request, record: true, eventId: crypto.randomUUID() }).catch(() => null);
      setVerdict(logged ?? card);
    } catch (cause) {
      setCheck(null); setVerdict(null); setError(cause instanceof Error ? cause.message : "Không kiểm tra được thẻ.");
    } finally { setBusy(false); }
  };

  /** Lets a refused card through with a reason: the logged read becomes a manual override (audited), and the visit goes on. */
  const override = async () => {
    if (!token || !verdict?.eventId) return;
    const reason = overrideReason.trim();
    setBusy(true); setError("");
    try {
      const response = await fetch(`${API}/api/cards/access/events/${verdict.eventId}/resolve`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "MANUAL_OVERRIDE", reason }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Không cho qua được.");
      setOverridden(reason);
      onCardChangeRef.current?.({ credential: credential.trim(), verdict: { ...verdict, decision: "MANUAL_OVERRIDE", decisionLabel: "Cho qua thủ công", recorded: true } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không cho qua được.");
    } finally { setBusy(false); }
  };

  const cardPlates = verdict?.decision === "GRANTED"
    ? [...new Set([...(verdict.allowedPlates ?? []), ...(verdict.entitlement?.plates ?? [])].map((item) => item.trim().toUpperCase()).filter(Boolean))]
    : [];
  const currentPlate = plate.trim().toUpperCase();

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
      <button type="button" data-testid="button-gate-check-card" onClick={() => void checkCard()} disabled={busy || credential.trim().length < 2} className="rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50">Kiểm tra thẻ</button>
    </div>
    <div className="mt-3 space-y-2">
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {check && <MonthlyPassResult check={check} />}
      {check?.found && byCard && check.pass && onUsePlate && check.pass.plateNumber !== currentPlate && (
        <button type="button" data-testid="use-pass-plate" onClick={() => { lastPlate.current = check.pass!.plateNumber; onUsePlate(check.pass!.plateNumber, check.pass!.vehicleType); }}
          className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground">
          Dùng biển số {check.pass.plateNumber} cho lượt {direction === "entry" ? "vào" : "ra"} này
        </button>
      )}
      {verdict && <CardVerdictResult verdict={verdict} />}
      {verdict && verdict.decision !== "GRANTED" && !overridable(verdict) && (
        <p className="text-xs font-semibold text-red-700" data-testid="gate-card-no-override">Thẻ đã báo mất/đã hủy hoặc xe trong danh sách cấm: không được cho qua thủ công. Giữ thẻ lại và báo quản lý bãi.</p>
      )}
      {verdict && verdict.decision !== "GRANTED" && overridable(verdict) && verdict.recorded && verdict.eventId && !overridden && (
        <div className="flex flex-wrap items-center gap-2" data-testid="gate-card-override">
          <input value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} aria-label="Lý do cho qua thủ công"
            placeholder="Lý do cho qua (ví dụ: khách xuất trình giấy tờ, quản lý đồng ý)" className="min-w-56 flex-1 rounded-lg border bg-background px-3 py-2 text-xs" />
          <button type="button" data-testid="button-gate-override" disabled={busy || overrideReason.trim().length < 3} onClick={() => void override()}
            className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 disabled:opacity-50">Cho qua thủ công</button>
        </div>
      )}
      {overridden && <p className="text-xs font-semibold text-amber-700" data-testid="gate-card-overridden">Đã cho qua thủ công: {overridden}. Lượt này được ghi ở “Cho qua thủ công”.</p>}
      {onUsePlate && cardPlates.filter((item) => item !== currentPlate).map((item) => (
        <button key={item} type="button" data-testid="use-card-plate" onClick={() => { lastPlate.current = item; onUsePlate(item, vehicleType ?? ""); }}
          className="mr-2 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground">
          Dùng biển số {item} cho lượt {direction === "entry" ? "vào" : "ra"} này
        </button>
      ))}
      {verdict?.decision === "GRANTED" && cardPlates.length === 0 && (
        <p className="text-xs text-muted-foreground" data-testid="gate-card-no-plate">
          Thẻ không gắn biển số. {direction === "entry" ? "Kiểm tra biển số xe rồi bấm “Đúng xe”: thẻ được ghi cùng lượt vào này." : "Nhập biển số xe để tìm lượt gửi."}
        </p>
      )}
      {!check && !verdict && !error && !busy && <p className="text-xs text-muted-foreground">{autoCheckPlate
        ? "Biển số đang xử lý sẽ được tự kiểm tra vé tháng. Xe có vé tháng hợp lệ được miễn phí khi ra. Thẻ khách, thẻ cư dân, thẻ nhân viên: quẹt thẻ để kiểm tra quyền."
        : "Quẹt thẻ để kiểm tra quyền và tìm biển số của xe."}</p>}
    </div>
  </section>;
}
