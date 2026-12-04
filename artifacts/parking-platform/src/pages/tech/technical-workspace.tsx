import { useLocation } from "wouter";
import { AlertTriangle } from "lucide-react";
import { PORTAL_NAV_GROUPS } from "@/store/portal-routes";

const DETAILS: Record<string, { description: string; columns: string[] }> = {
  "/tech/credential-sync": {
    description: "Theo dõi trạng thái đồng bộ thông tin thẻ, QR và định danh ANPR giữa hệ thống trung tâm và Local.",
    columns: ["Định danh credential", "Bãi / Local", "Nguồn cập nhật", "Lần đồng bộ gần nhất", "Trạng thái"],
  },
  "/tech/offline-policies": {
    description: "Tra cứu chính sách xác thực ngoại tuyến đã được cấu hình cho từng Local Installation.",
    columns: ["Bãi / Local", "Chế độ ngoại tuyến", "Thời hạn dữ liệu", "Hành vi khi mất mạng", "Trạng thái"],
  },
  "/tech/sync-status": {
    description: "Theo dõi hàng đợi đồng bộ, lỗi xung đột và thời điểm nhận xác nhận từ Local.",
    columns: ["Mã batch", "Bãi / Local", "Loại dữ liệu", "Thử lại gần nhất", "Kết quả"],
  },
};

export default function TechnicalWorkspace() {
  const [path] = useLocation();
  const menu = PORTAL_NAV_GROUPS.technical_admin.flatMap((group) =>
    group.items.map((item) => ({ ...item, group: group.label })),
  ).find((item) => item.path === path);
  const detail = DETAILS[path] ?? { description: "Cấu hình và kiểm tra hạ tầng kỹ thuật theo phạm vi được phân quyền.", columns: ["Mã đối tượng", "Bãi / Local", "Thông tin", "Cập nhật", "Trạng thái"] };

  return <main className="space-y-5" data-testid="technical-workspace">
    <header>
      <p className="text-xs font-semibold uppercase tracking-wider text-primary">{menu?.group ?? "Kỹ thuật & triển khai"}</p>
      <h1 className="mt-1 text-2xl font-bold text-foreground">{menu?.name ?? "Cấu hình kỹ thuật"}</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{detail.description}</p>
    </header>
    <section role="status" className="flex gap-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      <p className="text-sm text-muted-foreground">API lưu trữ và vận hành chức năng này chưa được nối. Không hiển thị dữ liệu mẫu, không gửi lệnh tới thiết bị, và không giả lập đồng bộ thành công.</p>
    </section>
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="border-b border-border p-4">
        <h2 className="font-semibold">{path === "/tech/credential-sync" ? "Biên nhận đồng bộ credential" : "Dữ liệu kỹ thuật"}</h2>
        <p className="mt-1 text-xs text-muted-foreground">Chỉ mở thao tác khi có API và quyền ghi tương ứng.</p>
      </div>
      <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm">
        <thead className="bg-secondary/40 text-xs text-muted-foreground"><tr>{detail.columns.map((column) => <th className="p-3" key={column}>{column}</th>)}</tr></thead>
        <tbody><tr><td colSpan={detail.columns.length} className="p-10 text-center"><p className="font-semibold text-foreground">Chưa có dữ liệu được tải</p><p className="mt-1 text-sm text-muted-foreground">Bảng sẽ hiển thị dữ liệu thật khi API kỹ thuật tương ứng sẵn sàng.</p></td></tr></tbody>
      </table></div>
    </section>
  </main>;
}
