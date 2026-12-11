import { useCallback, useEffect, useState } from "react";
import { useListParkingLots, useListPartners } from "@workspace/api-client-react";
import { Check, CircleDollarSign, Loader2, Plus, RefreshCw, Shield, X } from "lucide-react";

type Role = "super_admin" | "partner_admin" | "lot_admin" | "staff";
type Policy = {
  id?: number;
  scopeType: "global" | "partner" | "lot";
  scopeId: number | null;
  scopeName?: string;
  enabled: boolean;
  requesterRoles: Role[];
  approverRoles: Role[];
  updatedAt?: string;
};
type AdjustmentRequest = {
  id: number;
  transactionId: number;
  lotId: number;
  partnerId: number;
  requestType: "cash_confirmation" | "refund";
  amount: string | number;
  reason: string;
  evidenceReference: string;
  status: "pending" | "approved" | "rejected" | "completed";
  requestedBy: number;
  decisionReason?: string | null;
  plateNumber?: string | null;
  lotName?: string;
  partnerName?: string;
  createdAt: string;
};
const roleOptions: { value: Role; label: string }[] = [
  { value: "super_admin", label: "Super Admin" },
  { value: "partner_admin", label: "Partner Admin" },
  { value: "lot_admin", label: "Lot Admin" },
  { value: "staff", label: "Nhân viên" },
];
const roleLabel = (role: string) => roleOptions.find((option) => option.value === role)?.label ?? role;
const STATUS_TEXT: Record<AdjustmentRequest["status"], { label: string; tone: string }> = {
  pending: { label: "Chờ duyệt", tone: "bg-amber-100 text-amber-800" },
  approved: { label: "Đã duyệt · chờ cổng xác nhận hoàn tiền", tone: "bg-sky-100 text-sky-800" },
  rejected: { label: "Từ chối", tone: "bg-rose-100 text-rose-800" },
  completed: { label: "Hoàn tất", tone: "bg-emerald-100 text-emerald-800" },
};
const money = (value: number | string) => new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(Number(value));
const date = (value: string) => new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/transactions/${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `Lỗi máy chủ (${response.status})`);
  return body as T;
}

export default function TransactionAdjustments() {
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [requests, setRequests] = useState<AdjustmentRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [scopeType, setScopeType] = useState<Policy["scopeType"]>("global");
  const [scopeId, setScopeId] = useState("");
  const [requesterRoles, setRequesterRoles] = useState<Role[]>(["lot_admin"]);
  const [approverRoles, setApproverRoles] = useState<Role[]>(["super_admin"]);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const lots = [...(useListParkingLots().data ?? [])].sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const partners = [...(useListPartners().data ?? [])].sort((a, b) => a.companyName.localeCompare(b.companyName, "vi"));

  const load = useCallback(async () => {
    setError("");
    try {
      const [policyData, requestData] = await Promise.all([
        api<Policy[]>("adjustment-policies"),
        api<AdjustmentRequest[]>("adjustment-requests"),
      ]);
      setPolicies(policyData);
      setRequests(requestData);
    } catch (e) { setError(e instanceof Error ? e.message : "Không tải được dữ liệu."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const savePolicies = async (next: Policy[]) => {
    setBusy(true); setError(""); setNotice("");
    try {
      await api<Policy[]>("adjustment-policies", { method: "PUT", body: JSON.stringify({ policies: next.map(({ scopeType, scopeId, enabled, requesterRoles, approverRoles }) => ({ scopeType, scopeId, enabled, requesterRoles, approverRoles })) }) });
      setNotice("Đã lưu chính sách. Bãi xe ưu tiên hơn đối tác; đối tác ưu tiên hơn chính sách toàn hệ thống.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Không lưu được chính sách."); }
    finally { setBusy(false); }
  };
  const addPolicy = () => {
    const id = scopeType === "global" ? null : Number(scopeId);
    if (scopeType !== "global" && (!Number.isSafeInteger(id) || Number(id) < 1)) { setError(`Chọn ${scopeType === "partner" ? "đối tác" : "bãi xe"} cho chính sách.`); return; }
    const key = `${scopeType}:${id ?? "global"}`;
    if (policies.some((p) => `${p.scopeType}:${p.scopeId ?? "global"}` === key)) { setError("Phạm vi này đã có chính sách."); return; }
    void savePolicies([...policies, { scopeType, scopeId: id, enabled: true, requesterRoles, approverRoles }]);
  };
  const toggleRole = (list: Role[], set: (roles: Role[]) => void, role: Role) => set(list.includes(role) ? list.filter((x) => x !== role) : [...list, role]);
  const decide = async (item: AdjustmentRequest, decision: "approve" | "reject") => {
    const reason = notes[item.id]?.trim() ?? "";
    if (reason.length < 8) { setError("Nhập lý do xử lý tối thiểu 8 ký tự."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`adjustment-requests/${item.id}/decision`, { method: "POST", body: JSON.stringify({ decision, reason }) });
      setNotice(decision === "approve"
        ? "Đã duyệt. Hoàn tiền qua cổng chỉ hoàn tất khi nhận callback đã xác minh từ nhà cung cấp."
        : "Đã từ chối và lưu lý do xử lý.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Không xử lý được yêu cầu."); }
    finally { setBusy(false); }
  };
  const pending = requests.filter((item) => item.status === "pending");

  return <div className="mx-auto max-w-7xl space-y-6 p-5 md:p-8">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div><p className="text-xs font-bold uppercase tracking-[.18em] text-emerald-700">Financial Governance</p>
        <h1 className="mt-2 text-2xl font-bold text-slate-900">Hoàn phí & xác nhận tiền mặt</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">Yêu cầu cần có lý do và mã chứng từ. Duyệt tiền mặt ghi nhận giao dịch; hoàn tiền QR/thẻ chỉ được hoàn tất sau callback đã xác minh từ cổng thanh toán.</p></div>
      <button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold"><RefreshCw className="h-4 w-4"/> Làm mới</button>
    </header>
    {error && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}
    {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

    <section className="rounded-xl border bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center gap-2"><Shield className="h-5 w-5 text-emerald-700"/><h2 className="font-bold text-slate-900">Chính sách theo phạm vi</h2></div>
      <p className="mb-4 text-sm text-slate-600">Thứ tự áp dụng: bãi xe → đối tác → toàn hệ thống. Không có chính sách khớp thì từ chối yêu cầu.</p>
      <div className="grid gap-4 rounded-lg bg-slate-50 p-4 md:grid-cols-4">
        <label className="text-sm font-medium">Phạm vi<select className="mt-1 w-full rounded-md border bg-white p-2" value={scopeType} onChange={(e) => { setScopeType(e.target.value as Policy["scopeType"]); setScopeId(""); }}><option value="global">Toàn hệ thống</option><option value="partner">Đối tác</option><option value="lot">Bãi xe</option></select></label>
        {scopeType !== "global" && <label className="text-sm font-medium">{scopeType === "partner" ? "Đối tác" : "Bãi xe"}<select className="mt-1 w-full rounded-md border bg-white p-2" value={scopeId} onChange={(e) => setScopeId(e.target.value)}>
          <option value="">— Chọn {scopeType === "partner" ? "đối tác" : "bãi xe"} —</option>
          {scopeType === "partner" ? partners.map((partner) => <option key={partner.id} value={partner.id}>{partner.companyName}</option>)
            : lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}
        </select></label>}
        <div className="text-sm"><p className="mb-2 font-medium">Được gửi yêu cầu</p>{roleOptions.map((r) => <label key={r.value} className="mr-3 inline-flex items-center gap-1"><input type="checkbox" checked={requesterRoles.includes(r.value)} onChange={() => toggleRole(requesterRoles, setRequesterRoles, r.value)}/>{r.label}</label>)}</div>
        <div className="text-sm"><p className="mb-2 font-medium">Được duyệt</p>{roleOptions.map((r) => <label key={r.value} className="mr-3 inline-flex items-center gap-1"><input type="checkbox" checked={approverRoles.includes(r.value)} onChange={() => toggleRole(approverRoles, setApproverRoles, r.value)}/>{r.label}</label>)}</div>
        <button disabled={busy || !requesterRoles.length || !approverRoles.length} onClick={addPolicy} className="inline-flex w-fit items-center gap-2 self-end rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Plus className="h-4 w-4"/> Thêm phạm vi</button>
      </div>
      <div className="mt-4 divide-y rounded-lg border">
        {policies.length === 0 && <p className="p-4 text-sm text-slate-500">Chưa có chính sách. Tạo phạm vi để cho phép quy trình bắt đầu.</p>}
        {policies.map((policy) => <div key={`${policy.scopeType}:${policy.scopeId ?? "global"}`} className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div><p className="font-semibold">{policy.scopeName ?? (policy.scopeType === "global" ? "Toàn hệ thống" : `${policy.scopeType === "lot" ? "Bãi" : "Đối tác"} #${policy.scopeId}`)}</p>
            <p className="text-xs text-slate-500">Gửi: {policy.requesterRoles.map(roleLabel).join(", ")} · Duyệt: {policy.approverRoles.map(roleLabel).join(", ")}</p></div>
          <div className="flex items-center gap-3"><span className={`rounded-full px-2 py-1 text-xs font-bold ${policy.enabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{policy.enabled ? "Bật" : "Tắt"}</span>
            <button disabled={busy} onClick={() => void savePolicies(policies.map((p) => p.scopeType === policy.scopeType && p.scopeId === policy.scopeId ? { ...p, enabled: !p.enabled } : p))} className="rounded-md border px-3 py-1.5 text-xs font-semibold">Bật / tắt</button>
            <button disabled={busy} aria-label="Xóa chính sách" onClick={() => void savePolicies(policies.filter((p) => !(p.scopeType === policy.scopeType && p.scopeId === policy.scopeId)))} className="rounded-md border border-rose-200 p-1.5 text-rose-700"><X className="h-4 w-4"/></button>
          </div>
        </div>)}
      </div>
    </section>

    <section className="overflow-hidden rounded-xl border bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b p-5"><div className="flex items-center gap-2"><CircleDollarSign className="h-5 w-5 text-emerald-700"/><h2 className="font-bold">Hàng chờ xử lý</h2></div><span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900">{pending.length} chờ duyệt</span></div>
      {!requests.length ? <p className="p-6 text-sm text-slate-500">Chưa có yêu cầu nghiệp vụ.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3">Giao dịch / bãi</th><th className="p-3">Yêu cầu / chứng từ</th><th className="p-3">Trạng thái</th><th className="p-3">Xử lý</th></tr></thead><tbody className="divide-y">
        {requests.map((item) => <tr key={item.id} className="align-top"><td className="p-3"><b>TX-{item.transactionId}</b> · {money(item.amount)}<p className="text-xs text-slate-500">{item.plateNumber || "Không có biển số"} · {item.lotName} / {item.partnerName}</p><p className="text-xs text-slate-400">{date(item.createdAt)}</p></td>
          <td className="max-w-[340px] p-3"><b>{item.requestType === "refund" ? "Hoàn phí" : "Xác nhận tiền mặt"}</b><p className="mt-1">{item.reason}</p><p className="mt-1 break-all text-xs text-indigo-700">Chứng từ: {item.evidenceReference}</p></td>
          <td className="p-3"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${STATUS_TEXT[item.status]?.tone ?? "bg-slate-100"}`}>{STATUS_TEXT[item.status]?.label ?? item.status}</span>{item.decisionReason && <p className="mt-2 text-xs text-slate-500">{item.decisionReason}</p>}</td>
          <td className="w-64 p-3">{item.status === "pending" ? <div className="space-y-2"><textarea className="w-full rounded-md border p-2 text-xs" rows={2} placeholder="Lý do duyệt / từ chối (tối thiểu 8 ký tự)" value={notes[item.id] ?? ""} onChange={(e) => setNotes((old) => ({ ...old, [item.id]: e.target.value }))}/><div className="flex gap-2"><button disabled={busy} onClick={() => void decide(item, "approve")} className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1.5 text-xs font-bold text-white disabled:opacity-50"><Check className="h-3.5 w-3.5"/> Duyệt</button><button disabled={busy} onClick={() => void decide(item, "reject")} className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-2.5 py-1.5 text-xs font-bold text-rose-700 disabled:opacity-50"><X className="h-3.5 w-3.5"/> Từ chối</button></div></div> : <span className="text-xs text-slate-500">Đã xử lý</span>}</td></tr>)}
      </tbody></table></div>}
      {busy && <div className="flex items-center gap-2 border-t p-3 text-xs text-slate-500"><Loader2 className="h-4 w-4 animate-spin"/> Đang lưu…</div>}
    </section>
  </div>;
}
