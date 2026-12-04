import { useEffect, useState } from "react";
import { useParams } from "wouter";
import { CheckCircle2, Clock3, LoaderCircle, QrCode, ShieldCheck, XCircle } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { formatCurrency } from "@/lib/utils";

type DriverPayment = {
  orderReference: string;
  amount: number;
  currency: "VND";
  status: "pending" | "succeeded" | "failed" | "expired" | "cancelled" | "refunded";
  expiresAt: string;
  qrCode: null | { payload: string | null; imageUrl: string | null; expiresAt: string };
  receipt: null | { receiptReference: string; paidAt: string; amount: number; currency: string };
};

const apiBase = import.meta.env.VITE_API_BASE_URL ?? "";

export default function DriverPaymentPage() {
  const { token = "" } = useParams<{ token: string }>();
  const [data, setData] = useState<DriverPayment | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async (refresh: boolean) => {
      try {
        const response = await fetch(`${apiBase}/api/payment-orders/public/${encodeURIComponent(token)}${refresh ? "/refresh" : ""}`, {
          cache: "no-store",
          credentials: "omit",
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Không thể tải yêu cầu thanh toán.");
        if (active) {
          setData(result as DriverPayment);
          setError("");
          setChecking(false);
          if (result.status === "pending") timer = setTimeout(() => void load(true), 5000);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Không thể tải yêu cầu thanh toán.");
          setChecking(false);
        }
      }
    };
    if (token) void load(false);
    return () => { active = false; clearTimeout(timer); };
  }, [token]);

  const paid = data?.status === "succeeded";
  const terminal = data && ["failed", "expired", "cancelled", "refunded"].includes(data.status);
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900">
      <section className="mx-auto max-w-lg overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <header className="bg-slate-950 px-6 py-7 text-white">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-emerald-400/15 text-emerald-300"><QrCode /></span>
            <div><p className="text-sm text-slate-300">ParkOS · Thanh toán bãi xe</p><h1 className="text-xl font-semibold">Chi tiết thanh toán</h1></div>
          </div>
        </header>
        {checking && !data && !error ? <div className="flex items-center gap-3 p-8 text-sm text-slate-600"><LoaderCircle className="animate-spin" />Đang tải yêu cầu thanh toán…</div> : null}
        {error ? <div role="alert" className="m-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</div> : null}
        {data ? <div className="space-y-6 p-6">
          <div className="rounded-2xl bg-slate-50 p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Số tiền cần thanh toán</p>
            <p className="mt-1 text-3xl font-bold">{formatCurrency(data.amount)}</p>
            <p className="mt-3 break-all text-xs text-slate-500">Mã yêu cầu: {data.orderReference}</p>
          </div>
          {paid ? <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5" role="status">
            <p className="flex items-center gap-2 font-semibold text-emerald-800"><CheckCircle2 />Đã xác nhận thanh toán</p>
            {data.receipt ? <div className="mt-3 space-y-1 text-sm text-emerald-900">
              <p>Biên nhận: <strong>{data.receipt.receiptReference}</strong></p>
              <p>Số tiền: <strong>{formatCurrency(data.receipt.amount)}</strong></p>
              <p>Thời gian: {new Date(data.receipt.paidAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</p>
            </div> : null}
          </div> : null}
          {!paid && !terminal && data.qrCode?.payload ? <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200 p-5">
            <QRCodeSVG value={data.qrCode.payload} size={220} level="M" />
            <p className="text-center text-sm font-medium">Quét mã bằng ứng dụng MoMo để thanh toán</p>
            <p className="text-xs text-slate-500">Mã hết hạn lúc {new Date(data.expiresAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</p>
          </div> : null}
          {!paid && !terminal ? <div className="flex items-start gap-3 rounded-xl bg-blue-50 p-4 text-sm text-blue-900"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" /><p>Trang này chỉ hiển thị trạng thái do MoMo xác minh. Không đóng phiên xe hoặc mở barie.</p></div> : null}
          {terminal ? <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><XCircle className="mr-2 inline h-5 w-5" />Yêu cầu thanh toán đã {data.status === "expired" ? "hết hạn" : data.status === "refunded" ? "được hoàn tiền" : "kết thúc"}.</div> : null}
          {!paid && !terminal ? <p className="flex items-center justify-center gap-2 text-xs text-slate-500"><Clock3 className="h-4 w-4" />Trạng thái được tự động cập nhật</p> : null}
        </div> : null}
      </section>
      <p className="mx-auto mt-5 max-w-lg text-center text-xs text-slate-500">Không cung cấp mật khẩu, mã OTP hoặc thông tin đăng nhập trên trang này.</p>
    </main>
  );
}
