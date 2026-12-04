import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, CalendarClock, Check, CircleAlert, LoaderCircle, Plus, RefreshCw, Search, ShieldCheck, X } from "lucide-react";
import {
  getListOrganizationSiteRolesQueryKey,
  useCreateOrganizationSiteRole,
  useEndOrganizationSiteRole,
  useListOrganizationSiteRoles,
  useUpdateOrganizationSiteRole,
  type OrganizationSiteRole,
} from "@workspace/api-client-react";

type OrgOption = { id: number; organizationId: number | null; companyName: string; status: string };
type LotOption = { id: number; name: string; city: string; partnerId: number };
type RelationshipRole = "owner" | "investor" | "operator" | "franchise" | "service";
const roleLabels: Record<RelationshipRole, string> = {
  owner: "Chủ sở hữu", investor: "Nhà đầu tư", operator: "Đơn vị vận hành",
  franchise: "Nhượng quyền", service: "Đơn vị dịch vụ",
};
const styles = "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm";
const today = () => {
  const local = new Date();
  local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
  return local.toISOString().slice(0, 10);
};
const dateLabel = (value?: string | null) => value ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium" }).format(new Date(value)) : "Không thời hạn";
function headers(json = false): HeadersInit {
  const token = localStorage.getItem("parkos_token");
  return { ...(json ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}
async function getOptions<T>(path: string): Promise<T> {
  const response = await fetch(path, { headers: headers() });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || "Không thể tải danh mục.");
  return data as T;
}

export default function OrganizationSiteRoles() {
  const client = useQueryClient();
  const list = useListOrganizationSiteRoles();
  const create = useCreateOrganizationSiteRole();
  const update = useUpdateOrganizationSiteRole();
  const end = useEndOrganizationSiteRole();
  const [organizations, setOrganizations] = useState<OrgOption[]>([]);
  const [lots, setLots] = useState<LotOption[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<OrganizationSiteRole | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    organizationId: "", parkingLotId: "", relationshipRole: "operator" as RelationshipRole,
    isPrimaryManager: false, validFrom: today(), validTo: "",
  });

  useEffect(() => {
    let active = true;
    setOptionsLoading(true);
    Promise.all([getOptions<OrgOption[]>("/api/partners"), getOptions<LotOption[]>("/api/parking-lots")])
      .then(([orgRows, lotRows]) => {
        if (!active) return;
        setOrganizations(orgRows.filter((row) => row.organizationId).sort((a, b) => a.companyName.localeCompare(b.companyName, "vi")));
        setLots(lotRows.sort((a, b) => a.name.localeCompare(b.name, "vi")));
        setOptionsError("");
      })
      .catch((err) => active && setOptionsError(err instanceof Error ? err.message : "Không thể tải danh sách đối tác và bãi xe."))
      .finally(() => active && setOptionsLoading(false));
    return () => { active = false; };
  }, []);

  const rows = list.data ?? [];
  const visibleRows = useMemo(() => rows.filter((row) => {
    const text = `${row.organizationName ?? ""} ${row.lotName} ${row.city}`.toLocaleLowerCase();
    return text.includes(search.toLocaleLowerCase()) && (roleFilter === "all" || row.relationshipRole === roleFilter);
  }), [rows, search, roleFilter]);
  const activeCount = rows.filter((row) => row.status === "active").length;
  const managerCount = rows.filter((row) => row.status === "active" && row.isPrimaryManager).length;

  const refresh = async () => {
    await client.invalidateQueries({ queryKey: getListOrganizationSiteRolesQueryKey() });
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(""); setNotice("");
    try {
      if (editing) {
        await update.mutateAsync({
          id: editing.id,
          data: {
            relationshipRole: form.relationshipRole,
            isPrimaryManager: form.isPrimaryManager,
            validTo: form.validTo ? new Date(`${form.validTo}T23:59:59.999Z`).toISOString() : null,
          },
        });
        setNotice("Đã lưu phiên bản quan hệ mới; lịch sử cũ được giữ nguyên.");
      } else {
        if (!form.organizationId || !form.parkingLotId) throw new Error("Chọn tổ chức và bãi xe trước khi lưu.");
        await create.mutateAsync({
          data: {
            organizationId: Number(form.organizationId), parkingLotId: Number(form.parkingLotId),
            relationshipRole: form.relationshipRole, isPrimaryManager: form.isPrimaryManager,
            validFrom: new Date(`${form.validFrom}T00:00:00.000Z`).toISOString(),
            validTo: form.validTo ? new Date(`${form.validTo}T23:59:59.999Z`).toISOString() : null,
          },
        });
        setNotice("Đã tạo quan hệ tổ chức – bãi xe.");
      }
      setShowForm(false); setEditing(null);
      setForm({ organizationId: "", parkingLotId: "", relationshipRole: "operator", isPrimaryManager: false, validFrom: today(), validTo: "" });
      await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Không thể lưu quan hệ."); }
  };
  const startEdit = (row: OrganizationSiteRole) => {
    setEditing(row); setShowForm(true); setError(""); setNotice("");
    setForm({
      organizationId: String(row.organizationId ?? ""), parkingLotId: String(row.parkingLotId),
      relationshipRole: (row.relationshipRole in roleLabels ? row.relationshipRole : "operator") as RelationshipRole,
      isPrimaryManager: row.isPrimaryManager, validFrom: today(),
      validTo: row.validTo ? new Date(row.validTo).toISOString().slice(0, 10) : "",
    });
  };
  const endRelationship = async (row: OrganizationSiteRole) => {
    if (!window.confirm(`Kết thúc quan hệ ${row.organizationName ?? "tổ chức"} – ${row.lotName}? Lịch sử sẽ được giữ lại.`)) return;
    setError(""); setNotice("");
    try {
      await end.mutateAsync({ id: row.id });
      setNotice("Đã kết thúc quan hệ; dữ liệu lịch sử vẫn được lưu.");
      await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Không thể kết thúc quan hệ."); }
  };

  return <main className="mx-auto max-w-7xl space-y-5" data-testid="organization-site-roles">
    <header className="rounded-2xl border border-border bg-card p-5 sm:p-6">
      <p className="text-xs font-bold uppercase tracking-[.16em] text-primary">Super Admin · Organizations & Tenants</p>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div><h1 className="text-2xl font-extrabold">Quan hệ tổ chức – bãi xe</h1><p className="mt-1 max-w-3xl text-sm text-muted-foreground">Quản lý chủ sở hữu, nhà đầu tư, đơn vị vận hành và dịch vụ theo thời hạn. Thay đổi được lưu thành phiên bản, không ghi đè lịch sử.</p></div>
        <button onClick={() => { setEditing(null); setShowForm(true); setError(""); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground"><Plus className="h-4 w-4" /> Tạo quan hệ</button>
      </div>
    </header>

    {notice && <div role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-800 dark:text-emerald-200">{notice}</div>}
    {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</div>}
    {optionsError && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{optionsError}</div>}

    <section className="grid gap-3 sm:grid-cols-3">
      <article className="rounded-xl border border-border bg-card p-4"><p className="text-xs text-muted-foreground">Quan hệ đang hiệu lực</p><strong className="mt-1 block text-2xl">{activeCount}</strong></article>
      <article className="rounded-xl border border-border bg-card p-4"><p className="text-xs text-muted-foreground">Đơn vị quản lý chính</p><strong className="mt-1 block text-2xl">{managerCount}</strong></article>
      <article className="rounded-xl border border-border bg-card p-4"><p className="text-xs text-muted-foreground">Quy tắc bảo vệ</p><strong className="mt-1 flex items-center gap-2 text-sm"><ShieldCheck className="h-4 w-4 text-emerald-600" />Mỗi thời điểm tối đa một đơn vị quản lý chính / bãi</strong></article>
    </section>

    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <label className="relative min-w-[220px] flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm tổ chức, bãi xe, tỉnh/thành" className={`${styles} pl-9`} /></label>
        <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className={`${styles} w-auto min-w-[180px]`}><option value="all">Tất cả vai trò</option>{Object.entries(roleLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <button type="button" onClick={() => void list.refetch()} disabled={list.isFetching} aria-label="Tải lại quan hệ" className="rounded-lg border border-border p-2 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${list.isFetching ? "animate-spin" : ""}`} /></button>
      </div>
      {list.isLoading || optionsLoading ? <p role="status" className="p-8 text-center text-sm text-muted-foreground">Đang tải quan hệ và danh mục…</p>
        : list.isError ? <div role="alert" className="p-8 text-center text-sm text-destructive">Không thể tải quan hệ tổ chức – bãi xe. <button onClick={() => void list.refetch()} className="underline">Thử lại</button></div>
          : !visibleRows.length ? <div className="p-10 text-center"><Building2 className="mx-auto h-8 w-8 text-muted-foreground" /><p className="mt-2 font-semibold">Chưa có quan hệ phù hợp</p><p className="mt-1 text-sm text-muted-foreground">Tạo quan hệ mới hoặc đổi bộ lọc để xem các bản ghi hiện có.</p></div>
            : <div className="overflow-x-auto"><table className="w-full min-w-[940px] text-left text-sm"><thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="p-3">Tổ chức</th><th className="p-3">Bãi xe</th><th className="p-3">Vai trò</th><th className="p-3">Hiệu lực</th><th className="p-3">Quản lý chính</th><th className="p-3">Cập nhật bởi</th><th className="p-3">Thao tác</th></tr></thead><tbody>{visibleRows.map((row) => <tr key={row.id} className="border-t border-border align-top"><td className="p-3 font-semibold">{row.organizationName ?? "Tổ chức chưa liên kết"}<span className="block text-xs font-normal text-muted-foreground">ID #{row.organizationId ?? "—"}</span></td><td className="p-3">{row.lotName}<span className="block text-xs text-muted-foreground">{row.city}</span></td><td className="p-3">{roleLabels[row.relationshipRole as RelationshipRole] ?? row.relationshipRole}</td><td className="p-3">{dateLabel(row.validFrom)}<span className="block text-xs text-muted-foreground">đến {dateLabel(row.validTo)}</span></td><td className="p-3">{row.isPrimaryManager ? <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">Chính</span> : "—"}<span className="mt-1 block text-xs text-muted-foreground">{row.status === "active" ? "Đang hiệu lực" : "Đã kết thúc"}</span></td><td className="p-3">{row.changedByName ?? "—"}<span className="block text-xs text-muted-foreground">{row.changedByEmail ?? ""}</span></td><td className="p-3"><div className="flex gap-2"><button disabled={row.status !== "active" || update.isPending || end.isPending} onClick={() => startEdit(row)} className="rounded-md border border-border px-2.5 py-1.5 text-xs font-semibold disabled:opacity-40">Sửa phiên bản</button><button disabled={row.status !== "active" || end.isPending} onClick={() => void endRelationship(row)} className="rounded-md border border-border px-2.5 py-1.5 text-xs font-semibold text-destructive disabled:opacity-40">Kết thúc</button></div></td></tr>)}</tbody></table></div>}
    </section>

    {showForm && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) { setShowForm(false); setEditing(null); } }}>
      <section role="dialog" aria-modal="true" aria-labelledby="org-role-dialog-title" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-border bg-background p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3"><div><h2 id="org-role-dialog-title" className="text-lg font-bold">{editing ? "Sửa quan hệ bằng phiên bản mới" : "Tạo quan hệ tổ chức – bãi xe"}</h2><p className="mt-1 text-sm text-muted-foreground">Hệ thống lưu lại người thay đổi và thời điểm hiệu lực.</p></div><button onClick={() => { setShowForm(false); setEditing(null); }} aria-label="Đóng" className="rounded-lg border border-border p-2"><X className="h-4 w-4" /></button></div>
        <form onSubmit={submit} className="mt-5 space-y-4">
          {!editing && <><label className="block text-sm font-semibold">Tổ chức liên kết<select required value={form.organizationId} onChange={(e) => setForm({ ...form, organizationId: e.target.value })} className={`${styles} mt-1`}><option value="">Chọn tổ chức</option>{organizations.map((org) => <option key={org.organizationId} value={org.organizationId!}>{org.companyName} · {org.status}</option>)}</select></label>
          <label className="block text-sm font-semibold">Bãi xe<select required value={form.parkingLotId} onChange={(e) => setForm({ ...form, parkingLotId: e.target.value })} className={`${styles} mt-1`}><option value="">Chọn bãi xe</option>{lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name} · {lot.city}</option>)}</select></label></>}
          <label className="block text-sm font-semibold">Vai trò<select value={form.relationshipRole} onChange={(e) => setForm({ ...form, relationshipRole: e.target.value as RelationshipRole })} className={`${styles} mt-1`}>{Object.entries(roleLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          {!editing && <label className="block text-sm font-semibold">Bắt đầu hiệu lực<input required type="date" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} className={`${styles} mt-1`} /></label>}
          <label className="block text-sm font-semibold">Kết thúc hiệu lực (để trống nếu không thời hạn)<input type="date" value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} className={`${styles} mt-1`} /></label>
          <label className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm"><input type="checkbox" checked={form.isPrimaryManager} onChange={(e) => setForm({ ...form, isPrimaryManager: e.target.checked })} className="mt-0.5" /><span><strong>Đơn vị quản lý chính</strong><span className="mt-0.5 block text-xs text-muted-foreground">Chỉ một tổ chức được giữ vai trò này trên cùng bãi trong cùng khoảng hiệu lực.</span></span></label>
          {editing && <div className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground"><CalendarClock className="mr-1 inline h-4 w-4" />Bản ghi hiện tại #{editing.id} sẽ được lưu vào lịch sử; chỉnh sửa tạo mốc hiệu lực mới từ hiện tại.</div>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {form.isPrimaryManager && !editing && <p className="flex items-start gap-2 rounded-lg bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200"><CircleAlert className="h-4 w-4 shrink-0" />Nếu bãi đã có đơn vị quản lý chính chồng thời gian, máy chủ sẽ từ chối lưu và giữ nguyên dữ liệu.</p>}
          <div className="flex justify-end gap-2 border-t border-border pt-4"><button type="button" onClick={() => { setShowForm(false); setEditing(null); }} className="rounded-lg border border-border px-4 py-2 text-sm font-semibold">Hủy</button><button disabled={create.isPending || update.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50">{create.isPending || update.isPending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Lưu quan hệ</button></div>
        </form>
      </section>
    </div>}
  </main>;
}
