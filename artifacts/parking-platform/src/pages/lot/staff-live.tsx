import { useMemo, useState } from "react";
import { RefreshCw, Search, Users } from "lucide-react";
import { useListStaff } from "@workspace/api-client-react";
import { PortalDataError } from "@/components/portal-data-error";
import { StaffProfileEditor } from "@/components/staff-profile-editor";

const ROLES: Record<string, string> = {
  parking_manager: "Quản lý bãi", supervisor: "Giám sát", operator: "Vận hành",
  cashier: "Thu ngân", security: "Bảo vệ", technician: "Kỹ thuật",
};
const SHIFTS: Record<string, string> = { morning: "Ca sáng", afternoon: "Ca chiều", night: "Ca đêm" };
const STATUSES: Record<string, string> = {
  active: "Đang hoạt động",
  inactive: "Ngừng hoạt động",
  suspended: "Đã khóa",
  on_leave: "Đang nghỉ",
};

export default function LotStaff() {
  const query = useListStaff({});
  const [search, setSearch] = useState("");
  const [shift, setShift] = useState("all");
  const [status, setStatus] = useState("all");
  const staff = query.data ?? [];
  const filtered = useMemo(() => staff.filter((person) => {
    const term = search.trim().toLocaleLowerCase("vi");
    const matches = [person.name, person.employeeId, person.phone, person.email]
      .some((value) => value.toLocaleLowerCase("vi").includes(term));
    return (!term || matches)
      && (shift === "all" || person.shift === shift)
      && (status === "all" || person.status === status);
  }), [staff, search, shift, status]);

  return <main className="space-y-5" data-testid="lot-staff-live">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Site Admin · Nhân sự</p><h1 className="mt-1 text-2xl font-bold text-foreground">Nhân sự tại bãi</h1><p className="mt-1 text-sm text-muted-foreground">Danh sách được giới hạn theo bãi xe đang được phân quyền.</p></div><button type="button" onClick={() => void query.refetch()} disabled={query.isFetching} data-testid="button-refresh-lot-staff" className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />Làm mới</button></header>
    <section className="grid gap-3 sm:grid-cols-3">
      <article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Tổng nhân sự</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : query.isError ? "—" : staff.length}</p></article>
      <article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Đang hoạt động</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : query.isError ? "—" : staff.filter((person) => person.status === "active").length}</p></article>
      <article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Ca đang phân công</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : query.isError ? "—" : new Set(staff.filter((person) => person.status === "active").map((person) => person.shift)).size}</p></article>
    </section>
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex flex-wrap gap-3 border-b border-border p-4"><label className="relative min-w-[220px] flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm theo tên, mã nhân viên, email hoặc điện thoại" className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm" data-testid="input-lot-staff-search" /></label><select aria-label="Lọc theo ca" value={shift} onChange={(event) => setShift(event.target.value)} className="h-10 rounded-lg border border-border bg-background px-3 text-sm" data-testid="select-lot-staff-shift"><option value="all">Tất cả ca</option>{Object.entries(SHIFTS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><select aria-label="Lọc theo trạng thái" value={status} onChange={(event) => setStatus(event.target.value)} className="h-10 rounded-lg border border-border bg-background px-3 text-sm" data-testid="select-lot-staff-status"><option value="all">Tất cả trạng thái</option><option value="active">Đang hoạt động</option><option value="inactive">Ngừng hoạt động</option><option value="suspended">Đã khóa</option><option value="on_leave">Đang nghỉ</option></select></div>
      {query.isLoading ? <p role="status" className="p-8 text-center text-sm text-muted-foreground">Đang tải nhân sự…</p> : query.isError ? <PortalDataError error={query.error} message="Không tải được nhân sự trong phạm vi bãi. Không hiển thị danh sách mẫu." onRetry={() => void query.refetch()} className="m-4" /> : filtered.length === 0 ? <div className="p-10 text-center"><Users className="mx-auto h-8 w-8 text-muted-foreground/60" /><p className="mt-3 font-semibold text-foreground">{staff.length ? "Không tìm thấy kết quả" : "Chưa có nhân sự được gán cho bãi"}</p></div> :
        <div className="overflow-x-auto"><table className="w-full min-w-[860px] text-left text-sm"><thead className="bg-secondary/40 text-xs text-muted-foreground"><tr><th className="p-3">Nhân viên</th><th>Mã</th><th>Vai trò</th><th>Ca</th><th>Liên hệ</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>{filtered.map((person) => <tr key={person.id} className="border-t border-border"><td className="p-3 font-semibold">{person.name}</td><td className="font-mono text-xs">{person.employeeId}</td><td>{ROLES[person.role] ?? person.role}</td><td>{SHIFTS[person.shift] ?? person.shift}</td><td>{person.email}<span className="block text-xs text-muted-foreground">{person.phone}</span></td><td>{STATUSES[person.status] ?? person.status}</td><td><StaffProfileEditor staff={person} /></td></tr>)}</tbody></table></div>}
    </section>
    <p className="rounded-xl border border-sky-500/25 bg-sky-500/5 p-4 text-sm text-muted-foreground">Có thể sửa hồ sơ nghiệp vụ và ca làm việc. Trạng thái ở đây không thay đổi quyền đăng nhập; quản lý tài khoản nằm trong mục quyền truy cập riêng.</p>
  </main>;
}
