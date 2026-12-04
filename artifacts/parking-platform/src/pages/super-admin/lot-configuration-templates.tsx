import { useLocation } from "wouter";
import { ArrowRight, Camera, CircleDollarSign, Cpu, Network, Server, ShieldCheck } from "lucide-react";
import { DEVICE_ADAPTER_TARGETS, LOT_CONFIGURATION_TEMPLATES } from "./lot-configuration-templates-data";

export default function SuperAdminLotConfigurationTemplates() {
  const [, navigate] = useLocation();

  return (
    <main className="mx-auto w-full max-w-7xl space-y-6 p-4 md:p-6" data-testid="page-lot-configuration-templates">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Parking Network · Site Profiles</p>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Mẫu cấu hình bãi</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Chọn cấu hình khởi tạo theo MODE. MODE, mô hình triển khai, số làn và phương thức thanh toán sẽ được điền vào hồ sơ bãi mới; kỹ thuật viên vẫn phải đăng ký thiết bị thật và thông tin kết nối trước khi lưu.
        </p>
      </header>

      <div className="grid gap-4 xl:grid-cols-2">
        {LOT_CONFIGURATION_TEMPLATES.map((template) => (
          <article key={template.id} className="rounded-xl border border-border bg-card p-5 shadow-sm" data-testid={`card-lot-template-${template.id}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-primary">{template.modeLabel}</p>
                <h2 className="mt-1 text-lg font-semibold">{template.name}</h2>
              </div>
              <span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold">{template.deploymentLabel}</span>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">{template.summary}</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-border p-3">
                <div className="flex items-center gap-2 text-sm font-semibold"><Network className="h-4 w-4 text-primary" /> Làn xe</div>
                <p className="mt-1 text-sm text-muted-foreground">{template.entryLanes} vào · {template.exitLanes} ra</p>
              </div>
              <div className="rounded-lg border border-border p-3">
                <div className="flex items-center gap-2 text-sm font-semibold"><CircleDollarSign className="h-4 w-4 text-primary" /> Thanh toán</div>
                <p className="mt-1 text-sm text-muted-foreground">Tiền mặt & QR code</p>
              </div>
            </div>
            <div className="mt-4 space-y-2">
              <h3 className="text-sm font-semibold">Thiết bị và kết nối cần khai báo</h3>
              <ul className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-2">
                <li className="flex items-center gap-2"><Camera className="h-4 w-4 shrink-0" /> {template.entryLanes + template.exitLanes} camera ANPR</li>
                <li className="flex items-center gap-2"><Camera className="h-4 w-4 shrink-0" /> {template.entryLanes + template.exitLanes} camera giám sát</li>
                <li className="flex items-center gap-2"><Cpu className="h-4 w-4 shrink-0" /> Gateway/barrier theo làn</li>
                <li className="flex items-center gap-2">{template.deploymentMode === "HIGH_AVAILABILITY" ? <ShieldCheck className="h-4 w-4 shrink-0" /> : <Server className="h-4 w-4 shrink-0" />} {template.connectionSummary}</li>
              </ul>
            </div>
            <div className="mt-4 rounded-lg border border-border bg-muted/30 p-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold"><Server className="h-4 w-4 text-primary" /> Phần mềm tại bãi</h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">{template.softwarePlacement}</p>
            </div>
            <div className="mt-4 rounded-lg bg-amber-500/10 p-3 text-xs leading-5 text-amber-900 dark:text-amber-200">
              {template.importantNote}
            </div>
            <button
              type="button"
              onClick={() => navigate(`/super-admin/parking-lots?create=1&template=${template.id}`)}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90"
              data-testid={`button-use-lot-template-${template.id}`}
            >
              Tạo bãi theo mẫu này <ArrowRight className="h-4 w-4" />
            </button>
          </article>
        ))}
      </div>

      <section className="rounded-xl border border-border bg-card p-5" data-testid="section-device-adapter-compatibility">
        <div className="flex items-start gap-3">
          <Network className="mt-0.5 h-5 w-5 text-primary" />
          <div>
            <h2 className="font-semibold">Khung tương thích thiết bị nhiều hãng</h2>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
              Local Core dùng adapter để chuẩn hóa kết nối. Danh sách dưới đây là giao thức mục tiêu, không có nghĩa mọi model đã có driver hoặc đã được kiểm thử.
            </p>
          </div>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {DEVICE_ADAPTER_TARGETS.map((adapter) => (
            <article key={adapter.category} className="rounded-lg border border-border p-4">
              <h3 className="text-sm font-semibold">{adapter.category}</h3>
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {adapter.standards.map((standard) => (
                  <li key={standard} className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium">{standard}</li>
                ))}
              </ul>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">{adapter.note}</p>
            </article>
          ))}
        </div>
        <p className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs leading-5 text-muted-foreground">
          Chỉ hiển thị “Đang kết nối” sau khi adapter bắt tay thật và nhận dữ liệu gần nhất. Thiết bị chưa có adapter tương thích sẽ ở trạng thái “Chưa hỗ trợ / cần cấu hình”; không tự gửi lệnh barrier.
        </p>
      </section>
    </main>
  );
}
