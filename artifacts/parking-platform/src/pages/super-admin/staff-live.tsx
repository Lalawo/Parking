import { useMemo, useState } from "react";
import { Link } from "wouter";
import { AlertTriangle, Building2, Mail, Phone, RefreshCw, Search, Users } from "lucide-react";
import { useListStaff } from "@workspace/api-client-react";
import { StaffProfileEditor } from "@/components/staff-profile-editor";

const ROLE_LABELS: Record<string, string> = {
  parking_manager: "Quản lý bãi",
  supervisor: "Giám sát",
  operator: "Vận hành",
  cashier: "Thu ngân",
  security: "Bảo vệ",
  technician: "Kỹ thuật",
};

const SHIFT_LABELS: Record<string, string> = {
  morning: "Ca sáng",
  afternoon: "Ca chiều",
  night: "Ca đêm",
};

export default function SuperAdminStaff() {
  const query = useListStaff({});
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("all");
  const staff = query.data ?? [];
  const filtered = useMemo(() => staff.filter((person) => {
    const phrase = search.trim().toLocaleLowerCase("vi");
    const matchesText = !phrase || [
      person.name, person.employeeId, person.email, person.phone, person.lotName ?? "",
    ].some((value) => value.toLocaleLowerCase("vi").includes(phrase));
    return matchesText && (role === "all" || person.role === role);
  }), [staff, search, role]);
  const activeCount = staff.filter((person) => person.status === "active").length;
  const roleOptions = [...new Set(staff.map((person) => person.role))];

  return (
    <main className="space-y-5" data-testid="super-admin-staff">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Người dùng & phân quyền</p>
          <h1 className="mt-1 text-2xl font-bold text-foreground">Nhân sự nội bộ</h1>
          <p className="mt-1 text-sm text-muted-foreground">Danh sách nhân viên lấy từ hồ sơ nhân sự đang lưu trong hệ thống.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-50"
            data-testid="button-refresh-super-admin-staff">
            <RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />Làm mới
          </button>
          <Link href="/super-admin/accounts" className="inline-flex min-h-10 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">
            Quản lý tài khoản
          </Link>
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-2">
        <article className="rounded-xl border border-border bg-card p-4">
          <p className="text-sm text-muted-foreground">Tổng hồ sơ nhân sự</p>
          <p className="mt-2 text-2xl font-bold text-foreground">{query.isLoading ? "…" : query.isError ? "—" : staff.length}</p>
        </article>
        <article className="rounded-xl border border-border bg-card p-4">
          <p className="text-sm text-muted-foreground">Đang hoạt động</p>
          <p className="mt-2 text-2xl font-bold text-foreground">{query.isLoading ? "…" : query.isError ? "—" : activeCount}</p>
        </article>
      </section>

      <section className="rounded-2xl border border-border bg-card">
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <label className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm tên, mã, email, số điện thoại hoặc bãi"
              className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm outline-none focus:border-primary" />
          </label>
          <select aria-label="Lọc theo vai trò" value={role} onChange={(event) => setRole(event.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-sm">
            <option value="all">Tất cả vai trò</option>
            {roleOptions.map((value) => <option key={value} value={value}>{ROLE_LABELS[value] ?? value}</option>)}
          </select>
        </div>

        {query.isLoading ? (
          <p role="status" className="p-8 text-center text-sm text-muted-foreground">Đang tải hồ sơ nhân sự…</p>
        ) : query.isError ? (
          <div role="alert" className="flex items-start gap-3 p-6">
            <AlertTriangle className="mt-0.5 h-4 w-4 text-amber-600" />
            <div>
              <p className="font-semibold text-foreground">Không tải được hồ sơ nhân sự</p>
              <p className="mt-1 text-sm text-muted-foreground">Dữ liệu mẫu không được hiển thị thay thế. Hãy thử tải lại danh sách.</p>
              <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching}
                className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm font-semibold disabled:opacity-50"
                data-testid="button-retry-super-admin-staff">
                <RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />Thử lại
              </button>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center">
            <Users className="mx-auto h-8 w-8 text-muted-foreground/60" />
            <p className="mt-3 font-semibold text-foreground">{staff.length ? "Không tìm thấy hồ sơ phù hợp" : "Chưa có hồ sơ nhân sự"}</p>
            <p className="mt-1 text-sm text-muted-foreground">Danh sách chỉ hiển thị các bản ghi có trong hệ thống.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="bg-secondary/40 text-xs text-muted-foreground">
                <tr><th className="p-3">Nhân viên</th><th>Mã nhân viên</th><th>Vai trò / ca</th><th>Bãi xe</th><th>Liên hệ</th><th>Trạng thái</th><th>Thao tác</th></tr>
              </thead>
              <tbody>
                {filtered.map((person) => (
                  <tr key={person.id} className="border-t border-border">
                    <td className="p-3 font-semibold text-foreground">{person.name}</td>
                    <td className="font-mono text-xs text-muted-foreground">{person.employeeId}</td>
                    <td>{ROLE_LABELS[person.role] ?? person.role}<span className="block text-xs text-muted-foreground">{SHIFT_LABELS[person.shift] ?? person.shift}</span></td>
                    <td><span className="inline-flex items-center gap-1.5">{person.lotName ? <Building2 className="h-3.5 w-3.5" /> : null}{person.lotName ?? "Chưa gán bãi"}</span></td>
                    <td><span className="flex items-center gap-1.5"><Mail className="h-3.5 w-3.5" />{person.email}</span><span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><Phone className="h-3.5 w-3.5" />{person.phone}</span></td>
                    <td><span className={`rounded-full px-2 py-1 text-xs font-semibold ${person.status === "active" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-secondary text-muted-foreground"}`}>{person.status === "active" ? "Đang hoạt động" : person.status}</span></td>
                    <td><StaffProfileEditor staff={person} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <aside className="rounded-xl border border-sky-500/25 bg-sky-500/5 p-4 text-sm text-muted-foreground">
        Có thể sửa hồ sơ nghiệp vụ bằng dữ liệu lưu thật. Hiệu suất, lịch sử ca và lịch phân ca riêng chưa có API; trạng thái hồ sơ không thay đổi tài khoản đăng nhập.
      </aside>
    </main>
  );
}
