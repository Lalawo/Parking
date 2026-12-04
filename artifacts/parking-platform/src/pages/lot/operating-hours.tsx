import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CalendarDays, Clock3, Plus, RefreshCw, Save, Trash2 } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

type Day = { dayOfWeek: number; isOpen: boolean; openTime: string | null; closeTime: string | null };
type Exception = { date: string; label: string; isOpen: boolean; openTime: string | null; closeTime: string | null };
type Schedule = { id: number | null; lotId: number; weeklySchedule: Day[]; exceptions: Exception[]; version: number; updatedBy: number | null; updatedAt: string | null; legacyDefaults: boolean };
type History = { id: number; lotId: number; version: number; weeklySchedule: Day[]; exceptions: Exception[]; actorUserId: number | null; actorName: string; createdAt: string };

const labels = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật"];
const queryKey = (lotId: number) => ["lot-operating-hours", lotId] as const;

async function api<T>(url: string, token: string | null, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init, credentials: "include", cache: "no-store",
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(typeof body.error === "string" ? body.error : `Yêu cầu thất bại (${response.status}).`), { status: response.status });
  return body as T;
}

function defaultDraft(schedule?: Schedule) {
  return {
    weeklySchedule: schedule?.weeklySchedule ?? labels.map((_, dayOfWeek) => ({ dayOfWeek, isOpen: true, openTime: "06:00", closeTime: "22:00" })),
    exceptions: schedule?.exceptions ?? [],
  };
}

export default function SiteAdminOperatingHours() {
  const user = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.token);
  const lotId = user?.role === "lot_admin" ? user.parkingLotId ?? 0 : 0;
  const client = useQueryClient();
  const scheduleQuery = useQuery({ queryKey: queryKey(lotId), queryFn: () => api<Schedule>(`/api/parking-lots/${lotId}/operating-hours`, token), enabled: lotId > 0 });
  const historyQuery = useQuery({ queryKey: [...queryKey(lotId), "history"], queryFn: () => api<History[]>(`/api/parking-lots/${lotId}/operating-hours/history`, token), enabled: lotId > 0 });
  const [weeklySchedule, setWeeklySchedule] = useState<Day[]>(defaultDraft().weeklySchedule);
  const [exceptions, setExceptions] = useState<Exception[]>([]);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (scheduleQuery.data) {
      setWeeklySchedule(scheduleQuery.data.weeklySchedule);
      setExceptions(scheduleQuery.data.exceptions);
    }
  }, [scheduleQuery.data]);
  const saveMutation = useMutation({
    mutationFn: () => api<Schedule>(`/api/parking-lots/${lotId}/operating-hours`, token, {
      method: "PUT",
      body: JSON.stringify({ weeklySchedule, exceptions, expectedVersion: scheduleQuery.data?.version ?? 0 }),
    }),
    onSuccess: async (saved) => {
      setNotice(`Đã lưu lịch hoạt động, phiên bản ${saved.version}.`);
      await Promise.all([
        client.setQueryData(queryKey(lotId), saved),
        client.invalidateQueries({ queryKey: [...queryKey(lotId), "history"] }),
      ]);
    },
    onError: async (error: Error & { status?: number }) => {
      setNotice(error.status === 409 ? "Lịch đã được người khác cập nhật. Đang tải phiên bản mới nhất; hãy rà soát trước khi lưu lại." : error.message);
      if (error.status === 409) await client.invalidateQueries({ queryKey: queryKey(lotId) });
    },
  });
  const updateDay = (index: number, patch: Partial<Day>) => setWeeklySchedule((rows) => rows.map((row, i) => {
    if (i !== index) return row;
    const next = { ...row, ...patch };
    return next.isOpen ? next : { ...next, openTime: null, closeTime: null };
  }));
  const updateException = (index: number, patch: Partial<Exception>) => setExceptions((rows) => rows.map((row, i) => {
    if (i !== index) return row;
    const next = { ...row, ...patch };
    return next.isOpen ? next : { ...next, openTime: null, closeTime: null };
  }));
  const addException = () => setExceptions((rows) => [...rows, { date: "", label: "", isOpen: false, openTime: null, closeTime: null }]);
  const submit = (event: FormEvent) => { event.preventDefault(); setNotice(""); saveMutation.mutate(); };
  const loading = scheduleQuery.isLoading;
  const failed = scheduleQuery.isError;

  return <main className="mx-auto w-full max-w-5xl space-y-5" data-testid="site-admin-operating-hours">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Cấu hình bãi & thiết bị</p><h1 className="mt-1 text-2xl font-bold">Giờ hoạt động & ngày nghỉ</h1><p className="mt-1 text-sm text-muted-foreground">Lịch tuần và ngoại lệ theo ngày của bãi được phân quyền.</p></div>
      <button type="button" onClick={() => { void scheduleQuery.refetch(); void historyQuery.refetch(); }} disabled={loading} className="inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50"><RefreshCw className="h-4 w-4"/>Làm mới</button>
    </header>
    {!lotId ? <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">Tài khoản chưa được gán bãi để cấu hình lịch hoạt động.</p>
      : loading ? <p role="status" className="rounded-xl border p-5 text-sm">Đang tải lịch hoạt động…</p>
      : failed ? <section role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm"><p>{scheduleQuery.error instanceof Error ? scheduleQuery.error.message : "Không thể tải lịch."}</p><button type="button" className="mt-2 underline" onClick={() => void scheduleQuery.refetch()}>Thử lại</button></section>
      : scheduleQuery.data && <form onSubmit={submit} className="space-y-5">
        {scheduleQuery.data.legacyDefaults && <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">Đang hiển thị giờ mở/đóng cũ cho cả tuần. Lưu để tạo lịch tuần riêng và bắt đầu ghi lịch sử phiên bản.</p>}
        <section className="overflow-hidden rounded-xl border bg-card">
          <div className="flex items-center gap-2 border-b px-4 py-3"><Clock3 className="h-4 w-4 text-primary"/><h2 className="font-semibold">Lịch hằng tuần</h2></div>
          <div className="divide-y">{weeklySchedule.map((day, index) => <div key={day.dayOfWeek} className="grid gap-3 p-4 sm:grid-cols-[140px_100px_1fr_1fr] sm:items-center">
            <span className="font-medium">{labels[day.dayOfWeek]}</span>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={day.isOpen} onChange={(event) => updateDay(index, { isOpen: event.target.checked, openTime: event.target.checked ? day.openTime ?? "06:00" : null, closeTime: event.target.checked ? day.closeTime ?? "22:00" : null })}/>Mở cửa</label>
            <label className="text-xs text-muted-foreground">Mở cửa<input aria-label={`${labels[day.dayOfWeek]} mở cửa`} type="time" value={day.openTime ?? ""} disabled={!day.isOpen} required={day.isOpen} onChange={(event) => updateDay(index, { openTime: event.target.value })} className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm disabled:opacity-50"/></label>
            <label className="text-xs text-muted-foreground">Đóng cửa<input aria-label={`${labels[day.dayOfWeek]} đóng cửa`} type="time" value={day.closeTime ?? ""} disabled={!day.isOpen} required={day.isOpen} onChange={(event) => updateDay(index, { closeTime: event.target.value })} className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm disabled:opacity-50"/></label>
          </div>)}</div>
        </section>
        <section className="overflow-hidden rounded-xl border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3"><div className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-primary"/><h2 className="font-semibold">Ngày lễ & ngoại lệ</h2></div><button type="button" onClick={addException} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-3 text-sm"><Plus className="h-4 w-4"/>Thêm ngày</button></div>
          {exceptions.length === 0 ? <p className="p-4 text-sm text-muted-foreground">Chưa có ngoại lệ ngày nghỉ. Lịch tuần đang áp dụng cho mọi ngày.</p> : <div className="divide-y">{exceptions.map((item, index) => <div key={`${item.date}-${index}`} className="grid gap-3 p-4 sm:grid-cols-[1fr_1.5fr_110px_1fr_1fr_40px] sm:items-end">
            <label className="text-xs text-muted-foreground">Ngày<input type="date" required value={item.date} onChange={(event) => updateException(index, { date: event.target.value })} className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm"/></label>
            <label className="text-xs text-muted-foreground">Tên dịp<input required maxLength={120} value={item.label} onChange={(event) => updateException(index, { label: event.target.value })} placeholder="Ví dụ: Tết Nguyên Đán" className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm"/></label>
            <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={item.isOpen} onChange={(event) => updateException(index, { isOpen: event.target.checked, openTime: event.target.checked ? "06:00" : null, closeTime: event.target.checked ? "22:00" : null })}/>Mở cửa</label>
            <label className="text-xs text-muted-foreground">Mở<input type="time" required={item.isOpen} disabled={!item.isOpen} value={item.openTime ?? ""} onChange={(event) => updateException(index, { openTime: event.target.value })} className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm disabled:opacity-50"/></label>
            <label className="text-xs text-muted-foreground">Đóng<input type="time" required={item.isOpen} disabled={!item.isOpen} value={item.closeTime ?? ""} onChange={(event) => updateException(index, { closeTime: event.target.value })} className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm disabled:opacity-50"/></label>
            <button type="button" aria-label={`Xóa ngoại lệ ${item.label || index + 1}`} onClick={() => setExceptions((rows) => rows.filter((_, i) => i !== index))} className="inline-flex min-h-10 items-center justify-center rounded-md border text-destructive"><Trash2 className="h-4 w-4"/></button>
          </div>)}</div>}
        </section>
        {notice && <p role={saveMutation.isError ? "alert" : "status"} className="rounded-lg border p-3 text-sm">{notice}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-muted-foreground">Phiên bản {scheduleQuery.data.version} · {scheduleQuery.data.updatedAt ? `Cập nhật ${new Date(scheduleQuery.data.updatedAt).toLocaleString("vi-VN")}` : "Chưa lưu cấu hình riêng"}</p><button type="submit" disabled={saveMutation.isPending || !scheduleQuery.data} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saveMutation.isPending ? <RefreshCw className="h-4 w-4 animate-spin"/> : <Save className="h-4 w-4"/>}{saveMutation.isPending ? "Đang lưu…" : "Lưu lịch hoạt động"}</button></div>
      </form>}
    {lotId > 0 && <section className="rounded-xl border bg-card p-4"><h2 className="font-semibold">Lịch sử thay đổi</h2>{historyQuery.isLoading ? <p role="status" className="mt-2 text-sm text-muted-foreground">Đang tải lịch sử…</p> : historyQuery.isError ? <p role="alert" className="mt-2 text-sm text-destructive">{historyQuery.error instanceof Error ? historyQuery.error.message : "Không thể tải lịch sử."} <button className="underline" onClick={() => void historyQuery.refetch()}>Thử lại</button></p> : historyQuery.data?.length ? <ol className="mt-3 divide-y">{historyQuery.data.map((entry) => <li key={entry.id} className="py-3 text-sm"><strong>Phiên bản {entry.version}</strong><span className="ml-2 text-muted-foreground">{entry.actorName} · {new Date(entry.createdAt).toLocaleString("vi-VN")}</span><p className="mt-1 text-xs text-muted-foreground">{entry.weeklySchedule.filter((day) => day.isOpen).length}/7 ngày mở · {entry.exceptions.length} ngoại lệ</p></li>)}</ol> : <p className="mt-2 text-sm text-muted-foreground">Chưa có lịch sử. Lịch sử bắt đầu sau lần lưu đầu tiên.</p>}</section>}
  </main>;
}
