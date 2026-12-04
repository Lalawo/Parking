import { FormEvent, useEffect, useMemo, useState } from "react";
import { Building2, Pencil, Plus, RefreshCw, Search, X } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
type Department = {
  id: number; code: string; name: string; description: string | null;
  status: "active" | "inactive"; createdAt: string; updatedAt: string;
};
const blankForm = { id: 0, code: "", name: "", description: "" };

export default function SuperAdminDepartments() {
  const token = useAuthStore((state) => state.token);
  const [rows, setRows] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState(blankForm);
  const [formOpen, setFormOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    void fetch(`${API}/api/departments`, {
      headers: { Authorization: `Bearer ${token ?? ""}` }, cache: "no-store",
    }).then(async (response) => {
      const body = await response.json();
      if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được danh sách bộ phận.");
      if (active) setRows(body);
    }).catch((cause) => {
      if (active) setLoadError(cause instanceof Error ? cause.message : "Không tải được danh sách bộ phận.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, refresh]);

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("vi");
    return rows.filter((row) => !query || `${row.code} ${row.name} ${row.description ?? ""}`.toLocaleLowerCase("vi").includes(query));
  }, [rows, search]);
  const activeCount = rows.filter((row) => row.status === "active").length;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${API}/api/departments${form.id ? `/${form.id}` : ""}`, {
        method: form.id ? "PATCH" : "POST",
        headers: { Authorization: `Bearer ${token ?? ""}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          code: form.code.trim().toUpperCase(), name: form.name.trim(),
          description: form.description.trim() || null,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Không lưu được bộ phận.");
      setRows((current) => form.id ? current.map((row) => row.id === body.id ? body : row) : [...current, body].sort((a, b) => a.name.localeCompare(b.name, "vi")));
      setNotice(form.id ? "Đã cập nhật bộ phận." : "Đã tạo bộ phận.");
      setForm(blankForm); setFormOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không lưu được bộ phận.");
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (department: Department) => {
    setError(""); setNotice("");
    try {
      const response = await fetch(`${API}/api/departments/${department.id}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token ?? ""}`, "Content-Type": "application/json" },
        body: JSON.stringify({ status: department.status === "active" ? "inactive" : "active" }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Không đổi được trạng thái.");
      setRows((current) => current.map((row) => row.id === department.id ? body : row));
      setNotice(body.status === "active" ? "Đã kích hoạt bộ phận." : "Đã ngừng hoạt động bộ phận.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không đổi được trạng thái.");
    }
  };

  return <main className="space-y-5" data-testid="super-admin-departments">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Người dùng & phân quyền</p><h1 className="mt-1 flex items-center gap-2 text-2xl font-bold"><Building2 className="h-6 w-6 text-primary" />Bộ phận nội bộ</h1><p className="mt-1 text-sm text-muted-foreground">Quản lý mã, tên, mô tả và trạng thái hoạt động của bộ phận ParkOS.</p></div>
      <button type="button" onClick={() => { setForm(blankForm); setFormOpen(true); setError(""); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground"><Plus className="h-4 w-4" />Thêm bộ phận</button>
    </header>
    <section className="grid gap-3 sm:grid-cols-2"><article className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">Tổng bộ phận</p><p className="mt-2 text-2xl font-bold">{loading ? "…" : rows.length}</p></article><article className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">Đang hoạt động</p><p className="mt-2 text-2xl font-bold">{loading ? "…" : activeCount}</p></article></section>
    {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</div>}
    {notice && <div role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-800">{notice}</div>}
    <section className="overflow-hidden rounded-2xl border bg-card">
      <div className="flex flex-wrap items-center gap-3 border-b p-4">
        <label className="relative min-w-[220px] flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input aria-label="Tìm bộ phận" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm theo mã, tên hoặc mô tả" className="h-10 w-full rounded-lg border bg-background pl-9 pr-3 text-sm" /></label>
        <button type="button" onClick={() => setRefresh((value) => value + 1)} disabled={loading} className="inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm"><RefreshCw className="h-4 w-4" />Tải lại</button>
      </div>
      {loadError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 p-6"><p className="text-sm text-destructive">{loadError}</p><button type="button" onClick={() => setRefresh((value) => value + 1)} className="rounded-md border px-3 py-2 text-sm">Thử lại</button></div>
        : loading ? <p role="status" className="p-8 text-center text-sm text-muted-foreground">Đang tải bộ phận…</p>
          : filtered.length === 0 ? <div className="p-10 text-center"><Building2 className="mx-auto h-8 w-8 text-muted-foreground/60" /><p className="mt-3 font-semibold">{rows.length ? "Không tìm thấy bộ phận phù hợp" : "Chưa có bộ phận"}</p><p className="mt-1 text-sm text-muted-foreground">{rows.length ? "Thử từ khóa khác." : "Tạo bộ phận đầu tiên để tổ chức hồ sơ nhân sự."}</p></div>
            : <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-secondary/40 text-xs text-muted-foreground"><tr><th className="p-3">Mã</th><th>Bộ phận</th><th>Mô tả</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>{filtered.map((department) => <tr key={department.id} className="border-t"><td className="p-3 font-mono font-semibold">{department.code}</td><td className="font-semibold">{department.name}</td><td className="text-muted-foreground">{department.description || "—"}</td><td><span className={`rounded-full px-2 py-1 text-xs font-semibold ${department.status === "active" ? "bg-emerald-500/10 text-emerald-700" : "bg-secondary text-muted-foreground"}`}>{department.status === "active" ? "Đang hoạt động" : "Đã ngừng"}</span></td><td><div className="flex gap-2"><button type="button" onClick={() => setForm({ id: department.id, code: department.code, name: department.name, description: department.description ?? "" })} aria-label={`Sửa ${department.name}`} className="rounded border p-2"><Pencil className="h-4 w-4" /></button><button type="button" onClick={() => void toggleStatus(department)} className="rounded border px-2 py-1 text-xs">{department.status === "active" ? "Ngừng" : "Kích hoạt"}</button></div></td></tr>)}</tbody></table></div>}
    </section>
    {formOpen && <section className="rounded-2xl border bg-card p-4">
      <header className="mb-4 flex items-center justify-between"><h2 className="font-semibold">{form.id ? "Chỉnh sửa bộ phận" : "Thêm bộ phận"}</h2><button type="button" onClick={() => { setForm(blankForm); setFormOpen(false); setError(""); }} aria-label="Đóng biểu mẫu"><X className="h-4 w-4" /></button></header>
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Mã bộ phận<input required minLength={2} maxLength={30} value={form.code} onChange={(event) => setForm((current) => ({ ...current, code: event.target.value }))} className="mt-1 h-10 w-full rounded-md border bg-background px-3 font-mono uppercase" placeholder="VD: OPS" /></label>
        <label className="text-sm">Tên bộ phận<input required minLength={2} maxLength={120} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} className="mt-1 h-10 w-full rounded-md border bg-background px-3" placeholder="Tên bộ phận" /></label>
        <label className="text-sm sm:col-span-2">Mô tả<textarea maxLength={500} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} className="mt-1 min-h-20 w-full rounded-md border bg-background p-3" placeholder="Mục đích và phạm vi phụ trách" /></label>
        <div className="flex items-center justify-between text-xs text-muted-foreground sm:col-span-2"><span>{form.description.length}/500 ký tự</span><div className="flex gap-2"><button type="button" onClick={() => { setForm(blankForm); setFormOpen(false); }} className="rounded-md border px-3 py-2">Hủy</button><button disabled={saving} className="rounded-md bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50">{saving ? "Đang lưu…" : "Lưu bộ phận"}</button></div></div>
      </form>
    </section>}
  </main>;
}
