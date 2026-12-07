import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { Ban, CircleDollarSign, KeyRound, Lock, PlusCircle, RefreshCcw, Unlock } from "lucide-react";
import { askText } from "@/components/prompt-dialog";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

async function call<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API}/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "Thao tác không thành công.");
  return body as T;
}

type Policy = { id: number; code: string; name: string; vehicleType: string; monthlyFee: number | string; termMonths: number; allowedLotIds: number[]; allowedZones: string[]; enabled: boolean };
type Lot = { id: number; name: string; city?: string | null };
const todayVn = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
const money = (value: number) => `${new Intl.NumberFormat("vi-VN").format(value)} ₫`;

/** Super Admin form to issue a monthly pass (thuê bao) at any parking lot. */
export function IssueMonthlyPassForm({ token, onIssued }: { token: string; onIssued: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [lots, setLots] = useState<Lot[]>([]);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    lotId: "", plateNumber: "", vehicleType: "car", ownerName: "", ownerPhone: "", policyId: "",
    startsAt: todayVn(), months: "1", monthlyFee: "0", cardNumber: "", rfid: "", zone: "",
  });
  useEffect(() => {
    if (!open) return;
    let active = true;
    Promise.all([call<Lot[]>(token, "/parking-lots"), call<Policy[]>(token, "/tickets/card-pass/policies")])
      .then(([lotRows, policyRows]) => { if (active) { setLots(lotRows); setPolicies(policyRows); } })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Không tải được bãi và loại vé."); });
    return () => { active = false; };
  }, [open, token]);
  const applicable = useMemo(() => policies.filter((policy) => policy.enabled && policy.vehicleType === form.vehicleType
    && (!form.lotId || policy.allowedLotIds.length === 0 || policy.allowedLotIds.includes(Number(form.lotId)))), [policies, form.vehicleType, form.lotId]);
  const selected = applicable.find((policy) => String(policy.id) === form.policyId);
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const pass = await call<{ ticketNumber: string; plateNumber: string }>(token, "/tickets/monthly", { method: "POST", body: JSON.stringify({
        lotId: Number(form.lotId), plateNumber: form.plateNumber.trim(), vehicleType: form.vehicleType,
        ownerName: form.ownerName.trim(), ownerPhone: form.ownerPhone.trim(),
        cardNumber: form.cardNumber.trim() || undefined, rfid: form.rfid.trim() || undefined, zone: form.zone.trim() || undefined,
        monthlyFee: Number(form.monthlyFee || 0), startsAt: form.startsAt, months: Number(form.months || 1),
        ...(form.policyId ? { policyId: Number(form.policyId) } : {}),
      }) });
      setForm((current) => ({ ...current, plateNumber: "", ownerName: "", ownerPhone: "", cardNumber: "", rfid: "", zone: "" }));
      setOpen(false);
      onIssued(`Đã cấp vé tháng ${pass.ticketNumber} cho xe ${pass.plateNumber}. Phí tháng đang ở trạng thái chờ thanh toán.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không cấp được vé tháng."); }
    finally { setBusy(false); }
  };
  const input = "rounded-lg border bg-background px-3 py-2 text-sm";
  return <section className="rounded-2xl border bg-card p-5" data-testid="issue-monthly-pass">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><PlusCircle className="h-4 w-4 text-primary" />Cấp vé tháng (thuê bao) mới</h2>
        <p className="mt-1 text-xs text-muted-foreground">Đăng ký xe và chủ xe vào vé tháng tại một bãi. Sau khi cấp: ghi nhận thanh toán, rồi gán thẻ từ kho (hoặc nhập số thẻ ngay tại đây).</p>
      </div>
      <button type="button" onClick={() => setOpen((value) => !value)} className={`rounded-lg px-3 py-2 text-sm font-semibold ${open ? "border" : "bg-primary text-primary-foreground"}`}>{open ? "Đóng" : "Cấp vé tháng"}</button>
    </div>
    {open && <form onSubmit={submit} className="mt-4 grid gap-3 md:grid-cols-3">
      {error && <p role="alert" className="text-sm text-destructive md:col-span-3">{error}</p>}
      <select required aria-label="Bãi xe" value={form.lotId} onChange={(event) => set("lotId", event.target.value)} className={input}>
        <option value="">Chọn bãi xe</option>{lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}{lot.city ? ` · ${lot.city}` : ""}</option>)}
      </select>
      <input required aria-label="Biển số" placeholder="Biển số, ví dụ 51A-12345" value={form.plateNumber} onChange={(event) => set("plateNumber", event.target.value.toUpperCase())} className={`${input} font-mono`} />
      <select aria-label="Loại xe" value={form.vehicleType} onChange={(event) => { set("vehicleType", event.target.value); set("policyId", ""); }} className={input}>
        <option value="car">Ô tô</option><option value="motorbike">Xe máy</option><option value="truck">Xe tải</option>
      </select>
      <input required aria-label="Tên chủ xe" placeholder="Tên chủ xe / khách hàng" value={form.ownerName} onChange={(event) => set("ownerName", event.target.value)} className={input} />
      <input required aria-label="Số điện thoại" placeholder="Số điện thoại" value={form.ownerPhone} onChange={(event) => set("ownerPhone", event.target.value)} className={input} />
      <select aria-label="Loại vé" value={form.policyId} onChange={(event) => set("policyId", event.target.value)} className={input} required={applicable.length > 0}>
        <option value="">{applicable.length ? "Chọn loại vé (chính sách)" : "Không có chính sách phù hợp · nhập phí thủ công"}</option>
        {applicable.map((policy) => <option key={policy.id} value={policy.id}>{policy.code} · {policy.name} · {money(Number(policy.monthlyFee))}/{policy.termMonths} tháng</option>)}
      </select>
      <label className="text-xs text-muted-foreground">Ngày bắt đầu<input required type="date" aria-label="Ngày bắt đầu" value={form.startsAt} onChange={(event) => set("startsAt", event.target.value)} className={`${input} mt-1 w-full text-foreground`} /></label>
      {selected ? <p className="self-end text-xs text-muted-foreground md:col-span-2">Kỳ hạn {selected.termMonths} tháng, phí {money(Number(selected.monthlyFee))} theo chính sách {selected.code}.</p> : <>
        <label className="text-xs text-muted-foreground">Số tháng<input required type="number" min="1" max="24" aria-label="Số tháng" value={form.months} onChange={(event) => set("months", event.target.value)} className={`${input} mt-1 w-full text-foreground`} /></label>
        <label className="text-xs text-muted-foreground">Phí tháng (VND)<input required type="number" min="0" aria-label="Phí tháng" value={form.monthlyFee} onChange={(event) => set("monthlyFee", event.target.value)} className={`${input} mt-1 w-full text-foreground`} /></label>
      </>}
      <input aria-label="Số thẻ" placeholder="Số thẻ (không bắt buộc)" value={form.cardNumber} onChange={(event) => set("cardNumber", event.target.value.toUpperCase())} className={`${input} font-mono`} />
      <input aria-label="RFID" placeholder="RFID (không bắt buộc)" value={form.rfid} onChange={(event) => set("rfid", event.target.value.toUpperCase())} className={`${input} font-mono`} />
      <input aria-label="Khu vực" placeholder={selected?.allowedZones.length ? `Khu vực: ${selected.allowedZones.join(", ")}` : "Khu vực (không bắt buộc)"} value={form.zone} onChange={(event) => set("zone", event.target.value)} className={input} />
      <div className="md:col-span-3"><button disabled={busy || !form.lotId} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? "Đang cấp…" : "Cấp vé tháng"}</button></div>
    </form>}
  </section>;
}

export type ManagedPass = {
  id: number; ticketNumber: string; plateNumber: string; membershipStatus: string | null; paymentStatus?: string | null;
  monthlyFee?: number | string | null; feeAmount?: number | string | null; expiresAt?: string | null; cardNumber?: string | null;
};

/** Lifecycle buttons for one monthly pass: renew, lock/unlock, cancel, record payment, assign a card. */
export function MonthlyPassActions({ token, pass, canSeePayment = true, cardStockPath, onChanged }: {
  token: string; pass: ManagedPass; canSeePayment?: boolean; cardStockPath: string; onChanged: (message: string) => void;
}) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const run = async (key: string, path: string, init: RequestInit, message: string) => {
    setBusy(key); setError("");
    try { await call(token, path, init); onChanged(message); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Thao tác không thành công."); }
    finally { setBusy(""); }
  };
  const status = pass.membershipStatus;
  const cancelled = status === "cancelled";
  const renew = () => void run("renew", `/tickets/${pass.id}/monthly-renewals`, {
    method: "POST", body: JSON.stringify({ months: 1, monthlyFee: Number(pass.monthlyFee ?? 0), keepFee: true }),
  }, `Đã gia hạn vé ${pass.ticketNumber}. Kỳ phí mới đang chờ thanh toán.`);
  const setStatus = async (next: "active" | "suspended" | "cancelled") => {
    let reason = "";
    if (next !== "active") {
      const answer = await askText(next === "cancelled"
        ? `Lý do hủy vé ${pass.ticketNumber} (ít nhất 3 ký tự). Vé đã hủy không mở lại được, thẻ sẽ được trả về kho của bãi:`
        : `Lý do tạm khóa vé ${pass.ticketNumber} (ít nhất 3 ký tự):`, "", { minLength: 3 });
      if (!answer) return;
      reason = answer;
    }
    await run(next, `/tickets/${pass.id}/monthly-status`, { method: "PATCH", body: JSON.stringify({ membershipStatus: next, reason }) },
      next === "active" ? `Đã mở khóa vé ${pass.ticketNumber}.` : next === "suspended" ? `Đã tạm khóa vé ${pass.ticketNumber}; xe sẽ bị tính phí lượt.` : `Đã hủy vé ${pass.ticketNumber}.`);
  };
  const [payOpen, setPayOpen] = useState(false);
  const [payMethod, setPayMethod] = useState("cash");
  const [payAmount, setPayAmount] = useState(String(Number(pass.feeAmount ?? pass.monthlyFee ?? 0)));
  const pay = async () => {
    const amount = Number(payAmount || 0);
    await run("pay", `/tickets/${pass.id}/monthly-payment`, { method: "POST", body: JSON.stringify({ method: payMethod, amount }) },
      `Đã ghi nhận thanh toán ${money(amount)} cho vé ${pass.ticketNumber}.`);
    setPayOpen(false);
  };
  const button = "inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50";
  return <div className="space-y-2" data-testid={`pass-actions-${pass.id}`}>
    <div className="flex flex-wrap gap-2">
      {!cancelled && status === "active" && <button type="button" disabled={Boolean(busy)} onClick={renew} className={button}><RefreshCcw className="h-3.5 w-3.5" />{busy === "renew" ? "Đang gia hạn…" : "Gia hạn 1 kỳ"}</button>}
      {!cancelled && canSeePayment && pass.paymentStatus !== "paid" && <button type="button" disabled={Boolean(busy)} onClick={() => setPayOpen((value) => !value)} className={`${button} border-emerald-300 text-emerald-700`}><CircleDollarSign className="h-3.5 w-3.5" />Ghi nhận thanh toán</button>}
      {status === "active" && <button type="button" disabled={Boolean(busy)} onClick={() => void setStatus("suspended")} className={`${button} text-amber-700`}><Lock className="h-3.5 w-3.5" />Tạm khóa</button>}
      {status === "suspended" && <button type="button" disabled={Boolean(busy)} onClick={() => void setStatus("active")} className={`${button} text-emerald-700`}><Unlock className="h-3.5 w-3.5" />Mở khóa</button>}
      {!cancelled && <button type="button" disabled={Boolean(busy)} onClick={() => void setStatus("cancelled")} className={`${button} text-red-700`}><Ban className="h-3.5 w-3.5" />Hủy vé</button>}
      {!cancelled && <Link href={cardStockPath} className={button}><KeyRound className="h-3.5 w-3.5" />{pass.cardNumber ? "Đổi thẻ trong kho" : "Gán thẻ từ kho"}</Link>}
    </div>
    {payOpen && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/50 p-2 text-xs">
      <span className="font-semibold">Thu phí kỳ này:</span>
      <input type="number" min="0" aria-label="Số tiền thu" value={payAmount} onChange={(event) => setPayAmount(event.target.value)} className="w-32 rounded-md border bg-background px-2 py-1" />
      <select aria-label="Hình thức thanh toán" value={payMethod} onChange={(event) => setPayMethod(event.target.value)} className="rounded-md border bg-background px-2 py-1">
        <option value="cash">Tiền mặt</option><option value="transfer">Chuyển khoản</option><option value="card">Thẻ ngân hàng</option><option value="qr">QR</option>
      </select>
      <button type="button" disabled={Boolean(busy)} onClick={() => void pay()} className="rounded-md bg-emerald-700 px-3 py-1 font-semibold text-white disabled:opacity-50">{busy === "pay" ? "Đang ghi nhận…" : "Xác nhận đã thu"}</button>
    </div>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </div>;
}
