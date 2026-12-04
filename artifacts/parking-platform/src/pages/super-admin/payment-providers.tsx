import { Link } from "wouter";
import { ArrowLeft, CircleDollarSign, ShieldCheck } from "lucide-react";
import { PaymentProviderConfigurationPanel } from "./payment-provider-configuration";

export default function SuperAdminPaymentProviders() {
  return (
    <main className="mx-auto w-full max-w-6xl space-y-6" data-testid="page-payment-providers">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-primary">
            <ShieldCheck className="h-4 w-4" />
            Quản trị thanh toán
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Cổng thanh toán</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Theo dõi cấu hình VNPay, SePay/VietQR và MoMo; kiểm tra kết nối khi nhà cung cấp hỗ trợ.
            Thông tin bí mật chỉ được đọc từ Secrets và không hiển thị tại đây.
          </p>
        </div>
        <Link
          href="/super-admin/transactions"
          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-sm font-semibold text-foreground hover:bg-muted"
          data-testid="link-provider-transactions"
        >
          <ArrowLeft className="h-4 w-4" />
          Giao dịch
        </Link>
      </header>

      <section className="grid gap-3 sm:grid-cols-2" aria-label="Nguyên tắc vận hành cổng thanh toán">
        <article className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center gap-2 text-sm font-bold">
            <CircleDollarSign className="h-4 w-4 text-primary" />
            Cấu hình có nguồn gốc an toàn
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            Trang chỉ báo trạng thái từng trường cấu hình; không cho phép sửa hoặc xem giá trị khóa bí mật.
            Cập nhật bí mật qua Secrets rồi làm mới trạng thái.
          </p>
        </article>
        <article className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center gap-2 text-sm font-bold">
            <ShieldCheck className="h-4 w-4 text-primary" />
            Kiểm tra không làm phát sinh thanh toán
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            Kiểm tra kết nối chỉ xác minh khả năng xác thực/kết nối được backend hỗ trợ; không tạo giao dịch,
            không xác nhận thanh toán và không mở barie.
          </p>
        </article>
      </section>

      <PaymentProviderConfigurationPanel />
    </main>
  );
}
