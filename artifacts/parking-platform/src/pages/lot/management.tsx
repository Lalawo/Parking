import { Building2, Clock3, Map, Network, Settings2 } from "lucide-react";
import { Link } from "wouter";
import { useAuthStore } from "@/store/auth-store";

const lotAdminLinks = [
  { href: "/lot/site-information", label: "Hồ sơ bãi", detail: "Thông tin và trạng thái bãi đang được phân quyền.", icon: Building2 },
  { href: "/lot/zones", label: "Khu vực", detail: "Xem tầng, khu vực và sức chứa đã lưu.", icon: Map },
  { href: "/lot/operating-hours", label: "Giờ hoạt động", detail: "Cập nhật lịch tuần và ngày nghỉ của bãi.", icon: Clock3 },
  { href: "/lot/lane-topology", label: "Làn và thiết bị", detail: "Kiểm tra cấu hình làn, camera và thiết bị thật.", icon: Network },
  { href: "/lot/local/devices", label: "Thiết bị tại bãi", detail: "Mở danh sách thiết bị gắn với bãi.", icon: Settings2 },
];

export default function LotManagement() {
  const role = useAuthStore((state) => state.user?.role);
  const isPartner = role === "partner_admin";

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">
          {isPartner ? "Quản lý đối tác" : "Cấu hình bãi"}
        </p>
        <h1 className="mt-1 text-2xl font-bold">
          {isPartner ? "Bãi xe thuộc đối tác" : "Quản lý bãi xe"}
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          {isPartner
            ? "Mở danh sách bãi trong phạm vi đối tác để xem thông tin thật và chọn bãi cần quản lý."
            : "Các mục dưới đây mở màn hình dữ liệu thật. Cấu hình mẫu chưa lưu và thông số không có API đã được bỏ để tránh báo thành công giả."}
        </p>
      </header>

      {isPartner ? (
        <Link href="/partner/parking-lots" className="flex items-center gap-4 rounded-xl border bg-card p-5 transition-colors hover:bg-muted/50">
          <Building2 className="h-6 w-6 shrink-0 text-primary" />
          <span><strong className="block">Danh sách bãi xe</strong><span className="mt-1 block text-sm text-muted-foreground">Xem các bãi thuộc phạm vi đối tác.</span></span>
        </Link>
      ) : (
        <nav aria-label="Chức năng quản lý bãi" className="grid gap-3 sm:grid-cols-2">
          {lotAdminLinks.map(({ href, label, detail, icon: Icon }) => (
            <Link key={href} href={href} className="flex min-h-28 items-start gap-4 rounded-xl border bg-card p-5 transition-colors hover:bg-muted/50">
              <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <span><strong className="block">{label}</strong><span className="mt-1 block text-sm text-muted-foreground">{detail}</span></span>
            </Link>
          ))}
        </nav>
      )}
    </main>
  );
}
