import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Clock3,
  FileText,
  Loader2,
  Search,
  Ticket,
  X,
} from "lucide-react";
import {
  getListLostDamagedTicketCasesQueryKey,
  getListLostDamagedTicketSessionsQueryKey,
  useCreateLostDamagedTicketCase,
  useListLostDamagedTicketCases,
  useListLostDamagedTicketSessions,
  useReviewLostDamagedTicketCase,
} from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";

const dateText = (value: string | Date | null) => value
  ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" }).format(new Date(value))
  : "—";
const statusLabel: Record<string, string> = {
  pending: "Chờ duyệt",
  approved: "Đã duyệt",
  rejected: "Từ chối",
};
const statusClass: Record<string, string> = {
  pending: "border-amber-500/30 bg-amber-500/10 text-amber-800",
  approved: "border-emerald-500/30 bg-emerald-500/10 text-emerald-800",
  rejected: "border-red-500/30 bg-red-500/10 text-red-800",
};

export default function SiteAdminLostDamagedTickets() {
  const token = useAuthStore((state) => state.token);
  const queryClient = useQueryClient();
  const request = useMemo(() => token
    ? { headers: { Authorization: `Bearer ${token}` } }
    : undefined, [token]);
  const [search, setSearch] = useState("");
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [type, setType] = useState<"lost" | "damaged">("lost");
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState("");
  const [reviewReasons, setReviewReasons] = useState<Record<number, string>>({});
  const [message, setMessage] = useState("");
  const normalizedSearch = search.trim();
  const sessionsQuery = useListLostDamagedTicketSessions(
    { q: normalizedSearch },
    { query: { queryKey: getListLostDamagedTicketSessionsQueryKey({ q: normalizedSearch }), enabled: normalizedSearch.length >= 2 && !!token }, request },
  );
  const casesQuery = useListLostDamagedTicketCases({
    query: { queryKey: getListLostDamagedTicketCasesQueryKey(), enabled: !!token, refetchOnWindowFocus: true, staleTime: 15_000 },
    request,
  });
  const refreshCases = async () => {
    await queryClient.invalidateQueries({ queryKey: getListLostDamagedTicketCasesQueryKey() });
    await queryClient.invalidateQueries({ queryKey: ["/api/tickets/lost-damaged/sessions"] });
  };
  const createCase = useCreateLostDamagedTicketCase({
    request,
    mutation: {
      onSuccess: async () => {
        setSelectedSessionId(null);
        setSearch("");
        setReason("");
        setEvidence("");
        setMessage("Đã lưu hồ sơ và giữ nguyên vé cùng phiên xe gốc.");
        await refreshCases();
      },
      onError: (error) => setMessage(error.message || "Không thể gửi hồ sơ."),
    },
  });
  const reviewCase = useReviewLostDamagedTicketCase({
    request,
    mutation: {
      onSuccess: async () => {
        setMessage("Đã lưu quyết định và người duyệt.");
        await refreshCases();
      },
      onError: (error) => setMessage(error.message || "Không thể ghi nhận quyết định."),
    },
  });
  const sessions = sessionsQuery.data ?? [];
  const cases = casesQuery.data ?? [];
  const selectedSession = sessions.find((session) => session.id === selectedSessionId) ?? null;
  const pendingCount = cases.filter((item) => item.status === "pending").length;
  const reasonValid = reason.trim().length >= 3;
  const evidenceValid = evidence.trim().length >= 3;
  const createDisabled = !selectedSession || !reasonValid || !evidenceValid || createCase.isPending;

  const submitCase = () => {
    if (createDisabled || !selectedSession) return;
    setMessage("");
    createCase.mutate({ data: {
      sessionId: selectedSession.id,
      type,
      reason: reason.trim(),
      evidence: evidence.trim(),
    } });
  };
  const decide = (id: number, decision: "approved" | "rejected") => {
    const note = (reviewReasons[id] ?? "").trim();
    if (note.length < 3 || reviewCase.isPending) return;
    setMessage("");
    reviewCase.mutate({ id, data: { decision, reason: note } });
  };

  return (
    <main className="space-y-5" data-testid="site-admin-lost-damaged">
      <header className="rounded-xl border border-border bg-card p-5">
        <div className="flex items-start gap-3">
          <span className="rounded-lg bg-amber-500/10 p-2 text-amber-700"><Ticket className="h-5 w-5" /></span>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Vé lượt · Site Admin</p>
            <h1 className="mt-1 text-xl font-bold">Xử lý vé mất hoặc hỏng</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
              Tra cứu phiên xe thật của bãi, ghi nhận lý do và bằng chứng, rồi lưu quyết định duyệt.
              Hồ sơ được gắn với phiên gốc; chức năng này không phát hành vé thay thế.
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 text-xs">
          <span className="rounded-full border border-border px-3 py-1.5">Đang chờ duyệt: {pendingCount}</span>
          <span className="rounded-full border border-border px-3 py-1.5">Không xóa hoặc nhân bản phiên xe</span>
        </div>
      </header>

      {message && <p role="status" className="rounded-lg border border-primary/25 bg-primary/5 p-3 text-sm">{message}</p>}

      <section className="grid gap-5 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <article className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
          <div>
            <h2 className="font-semibold">Ghi nhận trường hợp</h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">Tìm theo biển số hoặc mã phiên. Chỉ phiên thuộc bãi được phân quyền mới xuất hiện.</p>
          </div>
          <label className="block text-sm font-medium" htmlFor="lost-ticket-session-search">Tìm phiên xe</label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              id="lost-ticket-session-search"
              data-testid="input-lost-ticket-session-search"
              value={search}
              onChange={(event) => { setSearch(event.target.value); setSelectedSessionId(null); }}
              placeholder="Nhập ít nhất 2 ký tự"
              className="h-11 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm"
            />
          </div>
          {sessionsQuery.isLoading && <p role="status" className="text-sm text-muted-foreground">Đang tìm phiên xe…</p>}
          {sessionsQuery.isError && <div className="rounded-lg border border-red-500/30 p-3 text-sm text-red-700">
            <p>Không tải được phiên xe: {sessionsQuery.error.message}</p>
            <button type="button" onClick={() => void sessionsQuery.refetch()} className="mt-2 min-h-9 rounded border px-3">Thử lại</button>
          </div>}
          {normalizedSearch.length >= 2 && !sessionsQuery.isLoading && !sessionsQuery.isError && sessions.length === 0 &&
            <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">Không có phiên phù hợp hoặc phiên đã có hồ sơ xử lý.</p>}
          {sessions.length > 0 && <div className="space-y-2" role="list" aria-label="Phiên xe phù hợp">
            {sessions.map((session) => (
              <button
                type="button"
                key={session.id}
                data-testid={`button-select-lost-ticket-session-${session.id}`}
                aria-pressed={selectedSessionId === session.id}
                onClick={() => setSelectedSessionId(session.id)}
                className={`w-full rounded-lg border p-3 text-left text-sm ${selectedSessionId === session.id ? "border-primary bg-primary/5" : "border-border hover:bg-secondary/50"}`}
              >
                <span className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                  Phiên #{session.id} · {session.plateNumber}
                  <span className="text-xs font-normal text-muted-foreground">{session.status === "active" ? "Đang đỗ" : "Đã kết thúc"}</span>
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {session.ticketNumber ? `Vé ${session.ticketNumber} · ` : ""}{dateText(session.entryTime)}
                </span>
              </button>
            ))}
          </div>}
          {selectedSession && <div className="space-y-3 border-t border-border pt-4">
            <div className="rounded-lg bg-secondary/50 p-3 text-sm">
              <p className="font-semibold">Phiên gốc #{selectedSession.id} · {selectedSession.plateNumber}</p>
              <p className="mt-1 text-xs text-muted-foreground">Vé hiện tại: {selectedSession.ticketNumber ?? "Chưa có mã vé liên kết"}</p>
            </div>
            <label className="block text-sm font-medium" htmlFor="lost-ticket-type">Loại hồ sơ</label>
            <select id="lost-ticket-type" value={type} onChange={(event) => setType(event.target.value as "lost" | "damaged")} className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
              <option value="lost">Mất vé</option>
              <option value="damaged">Vé hỏng</option>
            </select>
            <label className="block text-sm font-medium" htmlFor="lost-ticket-reason">Lý do</label>
            <textarea id="lost-ticket-reason" data-testid="input-lost-ticket-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} rows={3} className="w-full rounded-lg border border-border bg-background p-3 text-sm" placeholder="Mô tả tình huống được báo" />
            <label className="block text-sm font-medium" htmlFor="lost-ticket-evidence">Bằng chứng hoặc mã tham chiếu</label>
            <textarea id="lost-ticket-evidence" data-testid="input-lost-ticket-evidence" value={evidence} onChange={(event) => setEvidence(event.target.value)} maxLength={2000} rows={3} className="w-full rounded-lg border border-border bg-background p-3 text-sm" placeholder="Ghi nội dung đã đối chiếu hoặc mã biên bản" />
            <button type="button" data-testid="button-submit-lost-ticket-case" disabled={createDisabled} onClick={submitCase} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">
              {createCase.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Gửi hồ sơ
            </button>
            {createCase.isError && <p role="alert" className="text-sm text-red-700">{createCase.error.message}</p>}
          </div>}
        </article>

        <article className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold">Hồ sơ và quyết định</h2>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">Quyết định được lưu cùng người duyệt và thời điểm; chỉ hồ sơ đang chờ mới có thể xử lý.</p>
            </div>
            <button type="button" onClick={() => void casesQuery.refetch()} className="min-h-9 rounded-lg border border-border px-3 text-xs font-semibold">Làm mới</button>
          </div>
          {casesQuery.isLoading && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Đang tải hồ sơ…</p>}
          {casesQuery.isError && <div className="rounded-lg border border-red-500/30 p-3 text-sm text-red-700" role="alert">
            <p>Không tải được hồ sơ: {casesQuery.error.message}</p>
            <button type="button" onClick={() => void casesQuery.refetch()} className="mt-2 min-h-9 rounded border px-3">Thử lại</button>
          </div>}
          {!casesQuery.isLoading && !casesQuery.isError && cases.length === 0 && <div className="rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
            <FileText className="mx-auto mb-2 h-5 w-5" />
            Chưa có hồ sơ vé mất hoặc hỏng tại bãi này.
          </div>}
          <div className="space-y-3">
            {cases.map((item) => (
              <div key={item.id} data-testid={`lost-ticket-case-${item.id}`} className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">#{item.id} · Phiên #{item.sessionId} · {item.plateNumber}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{item.type === "lost" ? "Mất vé" : "Vé hỏng"}{item.ticketNumber ? ` · ${item.ticketNumber}` : ""} · Vào bãi {dateText(item.entryTime)}</p>
                  </div>
                  <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${statusClass[item.status] ?? ""}`}>{statusLabel[item.status] ?? item.status}</span>
                </div>
                <p className="mt-3 whitespace-pre-wrap text-sm">{item.reason}</p>
                <p className="mt-2 whitespace-pre-wrap rounded-md bg-secondary/40 p-2 text-xs leading-5 text-muted-foreground"><span className="font-semibold text-foreground">Bằng chứng:</span> {item.evidence}</p>
                <p className="mt-2 text-xs text-muted-foreground">Gửi bởi tài khoản #{item.submittedBy} · {dateText(item.createdAt)}</p>
                {item.reviewedAt && <p className="mt-1 text-xs text-muted-foreground">Duyệt bởi tài khoản #{item.reviewedBy} · {dateText(item.reviewedAt)}</p>}
                {item.reviewReason && <p className="mt-2 text-xs leading-5"><span className="font-semibold">Lý do quyết định:</span> {item.reviewReason}</p>}
                {item.status === "pending" && <div className="mt-3 space-y-2 border-t border-border pt-3">
                  <label className="block text-xs font-semibold" htmlFor={`review-reason-${item.id}`}>Lý do quyết định</label>
                  <textarea
                    id={`review-reason-${item.id}`}
                    value={reviewReasons[item.id] ?? ""}
                    onChange={(event) => setReviewReasons((current) => ({ ...current, [item.id]: event.target.value }))}
                    maxLength={1000}
                    rows={2}
                    className="w-full rounded-lg border border-border bg-background p-2.5 text-sm"
                    placeholder="Nhập ít nhất 3 ký tự"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={(reviewReasons[item.id] ?? "").trim().length < 3 || reviewCase.isPending} onClick={() => decide(item.id, "approved")} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white disabled:opacity-50"><Check className="h-4 w-4" />Duyệt yêu cầu</button>
                    <button type="button" disabled={(reviewReasons[item.id] ?? "").trim().length < 3 || reviewCase.isPending} onClick={() => decide(item.id, "rejected")} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-red-500/30 px-3 text-xs font-semibold text-red-700 disabled:opacity-50"><X className="h-4 w-4" />Từ chối</button>
                  </div>
                  {reviewCase.isError && <p role="alert" className="text-xs text-red-700">{reviewCase.error.message}</p>}
                </div>}
                {item.status !== "pending" && <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground"><Clock3 className="h-3.5 w-3.5" />Hồ sơ đã được xử lý; vé và phiên xe gốc vẫn được giữ nguyên.</p>}
              </div>
            ))}
          </div>
          {!casesQuery.isError && !casesQuery.isLoading && pendingCount === 0 && cases.length > 0 && <p className="flex items-center gap-2 rounded-lg bg-emerald-500/5 p-3 text-xs text-emerald-800"><AlertTriangle className="h-4 w-4" />Không có hồ sơ đang chờ quyết định.</p>}
        </article>
      </section>
    </main>
  );
}
