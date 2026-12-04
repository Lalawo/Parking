import { useMemo, useState } from "react";
import { Search, Users } from "lucide-react";
import { useListStaff } from "@workspace/api-client-react";
import { PortalDataError } from "@/components/portal-data-error";
import { StaffProfileEditor } from "@/components/staff-profile-editor";

const ROLE_NAMES: Record<string, string> = {
  parking_manager: "Quản lý bãi", supervisor: "Giám sát", operator: "Vận hành",
  cashier: "Thu ngân", security: "Bảo vệ", technician: "Kỹ thuật",
};

export default function PartnerStaff() {
  const query = useListStaff({});
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("all");
  const staff = query.data ?? [];
  const roles = [...new Set(staff.map((person) => person.role))];
  const filtered = useMemo(() => staff.filter((person) => {
    const needle = search.trim().toLocaleLowerCase("vi");
    const matches = [person.name, person.employeeId, person.email, person.lotName ?? ""]
      .some((value) => value.toLocaleLowerCase("vi").includes(needle));
    return (!needle || matches) && (role === "all" || person.role === role);
  }), [staff, search, role]);

  return <main className="space-y-5" data-testid="partner-staff-live">
    <header><p className="text-xs font-semibold uppercase tracking-wider text-primary">Partner Admin</p><h1 className="mt-1 text-2xl font-bold text-foreground">Nhân sự các bãi</h1><p className="mt-1 text-sm text-muted-foreground">Hồ sơ được lấy từ API và giới hạn theo quyền đối tác hiện tại.</p></header>
    <section className="grid gap-3 sm:grid-cols-2"><article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Tổng nhân sự</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : query.isError ? "—" : staff.length}</p></article><article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Đang hoạt động</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : query.isError ? "—" : staff.filter((person) => person.status === "active").length}</p></article></section>
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex flex-wrap gap-3 border-b border-border p-4"><label className="relative min-w-[230px] flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm nhân viên, mã, email, bãi xe" className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm" /></label><select aria-label="Lọc vai trò" value={role} onChange={(event) => setRole(event.target.value)} className="h-10 rounded-lg border border-border bg-background px-3 text-sm"><option value="all">Tất cả vai trò</option>{roles.map((value) => <option key={value} value={value}>{ROLE_NAMES[value] ?? value}</option>)}</select></div>
      {query.isLoading ? <p role="status" className="p-8 text-center text-sm text-muted-foreground">Đang tải nhân sự…</p> : query.isError ? <PortalDataError error={query.error} message="Không tải được hồ sơ nhân sự. Không hiển thị danh sách mẫu." onRetry={() => void query.refetch()} className="m-4" /> : filtered.length === 0 ? <div className="p-10 text-center"><Users className="mx-auto h-8 w-8 text-muted-foreground/60" /><p className="mt-3 font-semibold text-foreground">{staff.length ? "Không tìm thấy kết quả" : "Chưa có nhân sự trong phạm vi đối tác"}</p></div> :
        <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-secondary/40 text-xs text-muted-foreground"><tr><th className="p-3">Nhân viên</th><th>Mã</th><th>Vai trò</th><th>Bãi</th><th>Liên hệ</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>{filtered.map((person) => <tr key={person.id} className="border-t border-border"><td className="p-3 font-semibold">{person.name}</td><td className="font-mono text-xs">{person.employeeId}</td><td>{ROLE_NAMES[person.role] ?? person.role}</td><td>{person.lotName ?? "Chưa gán"}</td><td>{person.email}<span className="block text-xs text-muted-foreground">{person.phone}</span></td><td>{person.status === "active" ? "Đang hoạt động" : person.status}</td><td><StaffProfileEditor staff={person} /></td></tr>)}</tbody></table></div>}
    </section>
     <p className="rounded-xl border border-sky-500/25 bg-sky-500/5 p-4 text-sm text-muted-foreground">Có thể sửa hồ sơ nghiệp vụ và ca làm việc trong phạm vi đối tác. Màn hình này không tạo tài khoản đăng nhập hoặc thay đổi quyền truy cập.</p>
  </main>;
}
