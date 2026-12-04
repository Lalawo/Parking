import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Building2, CircleDollarSign, FileText, RefreshCw } from "lucide-react";
import { getListTransactionsQueryKey, useListTransactions } from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";
import { formatCurrency } from "@/lib/utils";
import { PortalDataError } from "@/components/portal-data-error";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
type Contract = { id: number; contractCode: string; servicePackage: string; startDate: string; endDate: string; platformFee: number | string; feePaymentStatus: string; status: string; notes?: string | null };
type Subscription = { id: number; planName: string; billingCycle: string; amount: number; startDate: string; endDate: string; status: string };

function dateLabel(value?: string | null) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "—" : parsed.toLocaleDateString("vi-VN");
}

export default function PartnerContracts() {
  const { token, user } = useAuthStore();
  const partnerId = user?.partnerId;
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  const transactions = useListTransactions(undefined, { query: { queryKey: getListTransactionsQueryKey(), enabled: Boolean(partnerId), refetchInterval: 300_000 } });

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!token || !partnerId) {
        setError("Tài khoản chưa được gắn với hồ sơ đối tác.");
        setLoading(false);
        return;
      }
      setLoading(true);
      setError("");
      setErrorStatus(null);
      try {
        const headers = { Authorization: `Bearer ${token}` };
        const [contractResponse, subscriptionResponse] = await Promise.all([
          fetch(`${API}/api/partners/${partnerId}/contracts`, { headers, cache: "no-store" }),
          fetch(`${API}/api/subscriptions`, { headers, cache: "no-store" }),
        ]);
        const [contractBody, subscriptionBody] = await Promise.all([contractResponse.json(), subscriptionResponse.json()]);
        if (!contractResponse.ok) { setErrorStatus(contractResponse.status); throw new Error(contractBody.error ?? "Không tải được hợp đồng."); }
        if (!subscriptionResponse.ok) { setErrorStatus(subscriptionResponse.status); throw new Error(subscriptionBody.error ?? "Không tải được gói dịch vụ."); }
        if (!Array.isArray(contractBody) || !Array.isArray(subscriptionBody)) throw new Error("Dữ liệu thương mại trả về không đúng định dạng.");
        if (active) {
          setContracts(contractBody);
          setSubscriptions(subscriptionBody);
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Không tải được dữ liệu hợp đồng.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [token, partnerId, reload]);

  const tx = transactions.data ?? [];
  const received = tx.filter((row) => row.status === "succeeded");
  const revenue = received.reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
  return <main className="space-y-5" data-testid="partner-commercial-workspace">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Commercial · Partner Portal</p><h1 className="mt-1 text-2xl font-bold">Hợp đồng, gói dịch vụ & quyết toán</h1><p className="mt-1 text-sm text-muted-foreground">Hợp đồng và thuê bao thuộc tài khoản đối tác; giao dịch được giới hạn theo quyền trên máy chủ.</p></div>
      <button type="button" onClick={() => { setReload((n) => n + 1); void transactions.refetch(); }} disabled={loading || transactions.isFetching} className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-50" data-testid="button-refresh-partner-commercial"><RefreshCw className="h-4 w-4" />Làm mới</button>
    </header>
    {error && <PortalDataError error={errorStatus ? { status: errorStatus } : null} message={error}
      forbiddenMessage="Tài khoản không có quyền xem hợp đồng hoặc thuê bao của đối tác. Hãy xác nhận liên kết tổ chức với quản trị viên."
      onRetry={() => setReload((n) => n + 1)} />}
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {[
        { label: "Hợp đồng", value: loading ? "…" : contracts.length, icon: FileText },
        { label: "Hợp đồng đang hiệu lực", value: loading ? "…" : contracts.filter((item) => item.status === "active").length, icon: Building2 },
        { label: "Gói dịch vụ", value: loading ? "…" : subscriptions.filter((item) => item.status === "active").length, icon: FileText },
        { label: "Giao dịch thành công", value: transactions.isLoading ? "…" : transactions.isError ? "—" : received.length, icon: CircleDollarSign },
      ].map(({ label, value, icon: Icon }) => <article key={label} className="rounded-xl border border-border bg-card p-4"><p className="flex items-center gap-2 text-sm text-muted-foreground"><Icon className="h-4 w-4 text-primary" />{label}</p><p className="mt-2 text-2xl font-bold">{value}</p></article>)}
    </section>
    {transactions.isError && <PortalDataError error={transactions.error} message="Không tải được giao dịch quyết toán. Hợp đồng và thuê bao vẫn được hiển thị riêng." onRetry={() => void transactions.refetch()} />}
    {!transactions.isError && <p className="rounded-xl border border-border bg-card p-4 text-sm">Tổng tiền giao dịch đã thanh toán trong danh sách gần nhất: <strong>{formatCurrency(revenue)}</strong>. Đối soát chi tiết theo từng giao dịch tại <Link href="/partner/transactions" className="font-semibold text-primary underline">Giao dịch thanh toán</Link>.</p>}
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="border-b border-border p-4"><h2 className="font-semibold">Hợp đồng đối tác</h2><p className="text-xs text-muted-foreground">Thông tin do Super Admin phát hành; Partner Portal chỉ xem và gửi yêu cầu điều chỉnh.</p></div>
      {loading ? <p role="status" className="p-8 text-center text-sm text-muted-foreground">Đang tải hợp đồng…</p> : error ? null : contracts.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">Chưa có hợp đồng được ghi nhận cho tổ chức.</p> :
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-secondary/40 text-xs text-muted-foreground"><tr><th className="p-3">Mã hợp đồng</th><th>Gói dịch vụ</th><th>Hiệu lực</th><th>Phí nền tảng</th><th>Thanh toán phí</th><th>Trạng thái</th></tr></thead><tbody>{contracts.map((item) => <tr key={item.id} className="border-t border-border"><td className="p-3 font-mono">{item.contractCode}</td><td>{item.servicePackage}</td><td>{dateLabel(item.startDate)} – {dateLabel(item.endDate)}</td><td>{formatCurrency(Number(item.platformFee))}</td><td>{item.feePaymentStatus}</td><td>{item.status}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="border-b border-border p-4"><h2 className="font-semibold">Gói dịch vụ đang áp dụng</h2><p className="text-xs text-muted-foreground">Ngày kết thúc và trạng thái lấy từ hồ sơ thuê bao.</p></div>
      {loading ? <p className="p-8 text-center text-sm text-muted-foreground">Đang tải thuê bao…</p> : error ? null : subscriptions.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">Chưa có thuê bao được cấu hình.</p> :
        <div className="divide-y divide-border">{subscriptions.map((item) => <article key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="font-semibold">{item.planName}</p><p className="text-xs text-muted-foreground">{item.billingCycle === "yearly" ? "Thanh toán năm" : "Thanh toán tháng"} · {dateLabel(item.startDate)} – {dateLabel(item.endDate)}</p></div><div className="text-right"><p className="font-semibold">{formatCurrency(Number(item.amount))}</p><p className="text-xs text-muted-foreground">{item.status}</p></div></article>)}</div>}
    </section>
    <Link href="/support/requests" className="inline-flex rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Gửi yêu cầu về hợp đồng hoặc quyết toán</Link>
  </main>;
}
