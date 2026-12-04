import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle, ArrowUpRight, Check, ChevronRight, Clock3, Headset,
  LoaderCircle, MessageSquareText, Plus, RefreshCw, Search, UserRound,
} from "lucide-react";
import {
  getGetSupportTicketQueryKey,
  getListSupportTicketAgentsQueryKey,
  getListSupportTicketsQueryKey,
  useCreateSupportTicket,
  useGetSupportTicket,
  useListSupportTicketAgents,
  useListSupportTickets,
  useUpdateSupportTicket,
} from "@workspace/api-client-react";
import type { SupportTicketInput, SupportTicketPriority, SupportTicketStatus, SupportTicketUpdate } from "@workspace/api-client-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Form, FormControl, FormField, FormItem, FormLabel, FormMessage,
} from "@/components/ui/form";

const requestSchema = z.object({
  subject: z.string().trim().min(3, "Tiêu đề cần có ít nhất 3 ký tự.").max(180, "Tiêu đề tối đa 180 ký tự."),
  description: z.string().trim().min(1, "Vui lòng mô tả vấn đề.").max(10000, "Mô tả tối đa 10.000 ký tự."),
  category: z.string().trim().min(1, "Vui lòng nhập danh mục.").max(80, "Danh mục tối đa 80 ký tự."),
  priority: z.enum(["low", "normal", "high", "urgent"]),
});
type RequestFormValues = z.infer<typeof requestSchema>;
const STATUSES: { value: SupportTicketStatus | "all"; label: string }[] = [
  { value: "all", label: "Tất cả trạng thái" },
  { value: "open", label: "Mới" },
  { value: "in_progress", label: "Đang xử lý" },
  { value: "waiting", label: "Chờ phản hồi" },
  { value: "resolved", label: "Đã giải quyết" },
  { value: "closed", label: "Đã đóng" },
];
const PRIORITIES: { value: SupportTicketPriority | "all"; label: string }[] = [
  { value: "all", label: "Tất cả mức độ" },
  { value: "urgent", label: "Khẩn cấp" },
  { value: "high", label: "Cao" },
  { value: "normal", label: "Thông thường" },
  { value: "low", label: "Thấp" },
];
const STATUS_LABELS: Record<SupportTicketStatus, string> = {
  open: "Mới", in_progress: "Đang xử lý", waiting: "Chờ phản hồi",
  resolved: "Đã giải quyết", closed: "Đã đóng",
};
const PRIORITY_LABELS: Record<SupportTicketPriority, string> = {
  low: "Thấp", normal: "Thông thường", high: "Cao", urgent: "Khẩn cấp",
};
const STATUS_STYLE: Record<SupportTicketStatus, string> = {
  open: "border-rose-400/25 bg-rose-400/10 text-rose-300",
  in_progress: "border-sky-400/25 bg-sky-400/10 text-sky-300",
  waiting: "border-amber-400/25 bg-amber-400/10 text-amber-300",
  resolved: "border-emerald-400/25 bg-emerald-400/10 text-emerald-300",
  closed: "border-border bg-secondary text-muted-foreground",
};
const PRIORITY_STYLE: Record<SupportTicketPriority, string> = {
  urgent: "text-rose-300", high: "text-orange-300", normal: "text-sky-300", low: "text-muted-foreground",
};

function dateTime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("vi-VN", { dateStyle: "medium", timeStyle: "short" });
}
function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Không thể tải dữ liệu. Vui lòng thử lại.";
}
function SkeletonRows() {
  return <div className="space-y-2 p-3" aria-label="Đang tải ticket">
    {[0, 1, 2, 3].map((item) => <div key={item} className="h-[94px] animate-pulse rounded-xl bg-secondary/70" />)}
  </div>;
}

export default function SuperAdminSupportTickets() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<SupportTicketStatus | "all">("all");
  const [priorityFilter, setPriorityFilter] = useState<SupportTicketPriority | "all">("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [draftStatus, setDraftStatus] = useState<SupportTicketStatus>("open");
  const [draftPriority, setDraftPriority] = useState<SupportTicketPriority>("normal");
  const [draftAssignee, setDraftAssignee] = useState("");
  const [note, setNote] = useState("");
  const [saveMessage, setSaveMessage] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [createSuccess, setCreateSuccess] = useState("");
  const createForm = useForm<RequestFormValues>({
    resolver: zodResolver(requestSchema),
    defaultValues: { subject: "", description: "", category: "", priority: "normal" },
  });
  const params = useMemo(() => ({
    ...(statusFilter === "all" ? {} : { status: statusFilter }),
    ...(priorityFilter === "all" ? {} : { priority: priorityFilter }),
    ...(search.trim() ? { search: search.trim() } : {}),
  }), [statusFilter, priorityFilter, search]);
  const ticketsQuery = useListSupportTickets(params);
  const agentsQuery = useListSupportTicketAgents();
  const detailQuery = useGetSupportTicket(selectedId ?? 0, {
    query: { enabled: selectedId !== null, queryKey: getGetSupportTicketQueryKey(selectedId ?? 0) },
  });
  const createTicket = useCreateSupportTicket();
  const updateTicket = useUpdateSupportTicket();
  const tickets = ticketsQuery.data ?? [];
  const ticketDetail = detailQuery.data;
  const ticket = ticketDetail?.ticket;

  useEffect(() => {
    if (selectedId !== null && tickets.length && !tickets.some((item) => item.id === selectedId)) {
      setSelectedId(tickets[0].id);
    } else if (selectedId === null && tickets.length) {
      setSelectedId(tickets[0].id);
    }
  }, [selectedId, tickets]);

  useEffect(() => {
    if (!ticket) return;
    setDraftStatus(ticket.status);
    setDraftPriority(ticket.priority);
    setDraftAssignee(ticket.assignedTo === null ? "" : String(ticket.assignedTo));
    setNote("");
    setSaveMessage("");
  }, [ticket]);

  const saveChanges = () => {
    if (!ticket) return;
    const data: SupportTicketUpdate = {
      status: draftStatus,
      priority: draftPriority,
      ...(!agentsQuery.isLoading && !agentsQuery.isError
        ? { assignedTo: draftAssignee ? Number(draftAssignee) : null }
        : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    setSaveMessage("");
    updateTicket.mutate({ id: ticket.id, data }, {
      onSuccess: async () => {
        setSaveMessage("Đã cập nhật ticket.");
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getListSupportTicketsQueryKey() }),
          queryClient.invalidateQueries({ queryKey: getGetSupportTicketQueryKey(ticket.id) }),
          queryClient.invalidateQueries({ queryKey: getListSupportTicketAgentsQueryKey() }),
        ]);
      },
    });
  };
  const submitNewTicket = createForm.handleSubmit((values) => {
    createTicket.mutate({ data: values as SupportTicketInput }, {
      onSuccess: async (created) => {
        createForm.reset();
        setCreateOpen(false);
        setCreateSuccess(`Đã tạo ticket ${created.ticketNumber}.`);
        setStatusFilter("all");
        setPriorityFilter("all");
        setSearch("");
        setSelectedId(created.id);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getListSupportTicketsQueryKey() }),
          queryClient.invalidateQueries({ queryKey: getGetSupportTicketQueryKey(created.id) }),
        ]);
      },
    });
  });

  const resetList = () => { void ticketsQuery.refetch(); };
  const slaIsLate = ticket ? new Date(ticket.slaDueAt).getTime() < Date.now() && !["resolved", "closed"].includes(ticket.status) : false;

  return (
    <div className="space-y-6" data-testid="page-support-tickets">
      <header className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
            <Headset className="h-4 w-4" /> Hỗ trợ vận hành
          </div>
          <h1 className="font-display text-2xl font-black text-foreground sm:text-3xl">Ticket hỗ trợ</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Theo dõi yêu cầu, phân công xử lý và cập nhật tiến độ theo SLA.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={resetList} disabled={ticketsQuery.isFetching}
            data-testid="button-refresh-support-tickets"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-secondary px-4 text-sm font-semibold text-foreground transition-colors hover:bg-secondary/70 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${ticketsQuery.isFetching ? "animate-spin" : ""}`} /> Làm mới
          </button>
          <button type="button" onClick={() => { createTicket.reset(); setCreateOpen(true); }}
            data-testid="button-open-create-ticket"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90">
            <Plus className="h-4 w-4" /> Tạo ticket
          </button>
        </div>
      </header>

      {createSuccess && <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-400/20 bg-emerald-400/5 px-4 py-3 text-sm font-semibold text-emerald-300" data-testid="status-ticket-created">
        <Check className="h-4 w-4" />{createSuccess}
        <button type="button" onClick={() => setCreateSuccess("")} aria-label="Đóng thông báo" data-testid="button-dismiss-ticket-created" className="ml-auto rounded px-2 py-1 text-xs text-emerald-200 hover:bg-emerald-400/10">Đóng</button>
      </div>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="support-ticket-summary">
        {[
          { label: "Đang mở", value: tickets.filter((item) => item.status === "open").length, tone: "text-rose-300" },
          { label: "Đang xử lý", value: tickets.filter((item) => item.status === "in_progress").length, tone: "text-sky-300" },
          { label: "Chờ phản hồi", value: tickets.filter((item) => item.status === "waiting").length, tone: "text-amber-300" },
          { label: "Trong danh sách", value: tickets.length, tone: "text-primary" },
        ].map((item) => <div key={item.label} className="rounded-xl border border-border bg-card px-4 py-3">
          <div className={`font-display text-2xl font-black ${item.tone}`} data-testid={`metric-ticket-${item.label}`}>{item.value}</div>
          <div className="mt-0.5 text-xs font-medium text-muted-foreground">{item.label}</div>
        </div>)}
      </div>

      <section className="grid min-h-[620px] grid-cols-1 overflow-hidden rounded-2xl border border-border bg-card lg:grid-cols-[minmax(320px,0.87fr)_minmax(0,1.4fr)]">
        <div className="flex min-h-[480px] flex-col border-b border-border lg:border-b-0 lg:border-r">
          <div className="space-y-3 border-b border-border p-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm theo mã, tiêu đề hoặc nội dung"
                aria-label="Tìm ticket" data-testid="input-search-support-tickets"
                className="h-10 w-full rounded-xl border border-border bg-background pl-9 pr-3 text-sm text-foreground outline-none transition focus:border-primary/60" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as SupportTicketStatus | "all")}
                aria-label="Lọc theo trạng thái" data-testid="select-filter-ticket-status"
                className="h-9 min-w-0 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary/60">
                {STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
              <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value as SupportTicketPriority | "all")}
                aria-label="Lọc theo mức độ" data-testid="select-filter-ticket-priority"
                className="h-9 min-w-0 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary/60">
                {PRIORITIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </div>
          </div>
          <div className="flex items-center justify-between px-4 py-3">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Danh sách ticket</span>
            <span className="font-mono text-xs text-muted-foreground" data-testid="text-ticket-result-count">{tickets.length}</span>
          </div>
          <div className="flex-1 space-y-2 overflow-y-auto px-3 pb-3">
            {ticketsQuery.isLoading ? <SkeletonRows /> : ticketsQuery.isError ? <div className="m-2 rounded-xl border border-destructive/25 bg-destructive/5 p-4" data-testid="error-support-ticket-list">
              <div className="flex items-center gap-2 text-sm font-semibold text-destructive"><AlertCircle className="h-4 w-4" />Không tải được ticket</div>
              <p className="mt-1 text-xs text-muted-foreground">{errorText(ticketsQuery.error)}</p>
              <button type="button" onClick={() => void ticketsQuery.refetch()} data-testid="button-retry-support-tickets"
                className="mt-3 rounded-lg bg-secondary px-3 py-1.5 text-xs font-bold text-foreground">Thử lại</button>
            </div> : tickets.length === 0 ? <div className="mx-2 my-4 rounded-xl border border-dashed border-border px-5 py-10 text-center" data-testid="empty-support-tickets">
              <MessageSquareText className="mx-auto h-8 w-8 text-muted-foreground/50" />
              <p className="mt-3 text-sm font-semibold text-foreground">Không có ticket phù hợp</p>
              <p className="mt-1 text-xs text-muted-foreground">Thay đổi bộ lọc để xem các yêu cầu khác.</p>
            </div> : tickets.map((item) => {
              const active = selectedId === item.id;
              return <button key={item.id} type="button" onClick={() => setSelectedId(item.id)}
                data-testid={`button-select-ticket-${item.id}`} aria-pressed={active}
                className={`w-full rounded-xl border p-3 text-left transition-colors ${active ? "border-primary/40 bg-primary/5" : "border-border bg-background/40 hover:bg-secondary/50"}`}>
                <div className="flex items-start justify-between gap-2">
                  <span className="font-mono text-[11px] font-bold text-primary" data-testid={`text-ticket-number-${item.id}`}>{item.ticketNumber}</span>
                  <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${STATUS_STYLE[item.status]}`} data-testid={`status-ticket-${item.id}`}>{STATUS_LABELS[item.status]}</span>
                </div>
                <p className="mt-2 line-clamp-2 text-sm font-bold leading-snug text-foreground" data-testid={`text-ticket-subject-${item.id}`}>{item.subject}</p>
                <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="min-w-0 truncate">{item.requesterName} · {item.category}</span>
                  <span className={`shrink-0 font-bold ${PRIORITY_STYLE[item.priority]}`}>{PRIORITY_LABELS[item.priority]}</span>
                </div>
              </button>;
            })}
          </div>
        </div>

        <div className="min-w-0">
          {selectedId === null ? <div className="flex h-full min-h-[440px] flex-col items-center justify-center px-6 text-center" data-testid="empty-ticket-selection">
            <MessageSquareText className="h-10 w-10 text-muted-foreground/40" />
            <p className="mt-3 text-sm font-bold text-foreground">Chọn ticket để xem chi tiết</p>
            <p className="mt-1 text-xs text-muted-foreground">Thông tin yêu cầu và lịch sử xử lý sẽ hiển thị tại đây.</p>
          </div> : detailQuery.isLoading ? <div className="space-y-4 p-6" aria-label="Đang tải chi tiết ticket">
            <div className="h-8 w-1/2 animate-pulse rounded bg-secondary" /><div className="h-24 animate-pulse rounded-xl bg-secondary" /><div className="h-48 animate-pulse rounded-xl bg-secondary" />
          </div> : detailQuery.isError ? <div className="m-5 rounded-xl border border-destructive/25 bg-destructive/5 p-5" data-testid="error-ticket-detail">
            <div className="flex items-center gap-2 font-bold text-destructive"><AlertCircle className="h-4 w-4" />Không tải được chi tiết ticket</div>
            <p className="mt-2 text-sm text-muted-foreground">{errorText(detailQuery.error)}</p>
            <button type="button" onClick={() => void detailQuery.refetch()} data-testid="button-retry-ticket-detail"
              className="mt-4 rounded-lg bg-secondary px-3 py-2 text-xs font-bold">Thử tải lại</button>
          </div> : ticket ? <div className="flex h-full flex-col">
            <div className="border-b border-border p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-bold text-primary">{ticket.ticketNumber}</span>
                <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${STATUS_STYLE[ticket.status]}`}>{STATUS_LABELS[ticket.status]}</span>
                <span className={`text-xs font-bold ${PRIORITY_STYLE[ticket.priority]}`}>{PRIORITY_LABELS[ticket.priority]} ưu tiên</span>
              </div>
              <h2 className="mt-3 font-display text-xl font-black leading-tight text-foreground sm:text-2xl" data-testid={`text-ticket-detail-subject-${ticket.id}`}>{ticket.subject}</h2>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-muted-foreground" data-testid={`text-ticket-description-${ticket.id}`}>{ticket.description}</p>
              <div className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 border-t border-border pt-4 text-xs sm:grid-cols-2">
                <div className="flex items-center gap-2 text-muted-foreground"><UserRound className="h-4 w-4 shrink-0 text-primary" /><span>Người gửi: <strong className="text-foreground" data-testid={`text-ticket-requester-${ticket.id}`}>{ticket.requesterName}</strong></span></div>
                <div className="flex items-center gap-2 text-muted-foreground"><Clock3 className="h-4 w-4 shrink-0 text-primary" /><span>SLA: <strong className={slaIsLate ? "text-rose-300" : "text-foreground"} data-testid={`text-ticket-sla-${ticket.id}`}>{dateTime(ticket.slaDueAt)}{slaIsLate ? " · Quá hạn" : ""}</strong></span></div>
                <div className="text-muted-foreground">Danh mục: <strong className="text-foreground">{ticket.category}</strong></div>
                <div className="text-muted-foreground">Tạo lúc: <strong className="text-foreground">{dateTime(ticket.createdAt)}</strong></div>
              </div>
            </div>

            <div className="grid gap-6 p-5 sm:p-6 xl:grid-cols-[minmax(0,1fr)_minmax(220px,0.72fr)]">
              <section className="min-w-0">
                <h3 className="mb-4 flex items-center gap-2 text-sm font-black text-foreground"><Clock3 className="h-4 w-4 text-primary" />Lịch sử xử lý</h3>
                {detailQuery.data?.events.length ? <ol className="space-y-0" data-testid="list-ticket-events">
                  {detailQuery.data.events.map((event, index) => <li key={event.id} className="relative flex gap-3 pb-5 last:pb-0" data-testid={`event-ticket-${event.id}`}>
                    {index < detailQuery.data!.events.length - 1 && <span className="absolute bottom-0 left-[5px] top-3 w-px bg-border" />}
                    <span className="relative mt-1 h-3 w-3 shrink-0 rounded-full border-2 border-primary bg-card" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                        <p className="text-xs font-bold text-foreground">{event.actorName} <span className="font-medium text-muted-foreground">{event.action}</span></p>
                        <time className="text-[10px] text-muted-foreground">{dateTime(event.createdAt)}</time>
                      </div>
                      {(event.fromValue || event.toValue) && <p className="mt-1 text-xs text-muted-foreground">{event.fromValue || "—"} <ChevronRight className="inline h-3 w-3" /> {event.toValue || "—"}</p>}
                      {event.note && <p className="mt-1 rounded-lg bg-secondary/70 px-3 py-2 text-xs leading-5 text-muted-foreground">{event.note}</p>}
                    </div>
                  </li>)}
                </ol> : <div className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground" data-testid="empty-ticket-events">Chưa có sự kiện xử lý.</div>}
              </section>

              <section className="h-fit rounded-xl border border-border bg-background/50 p-4" aria-label="Cập nhật ticket">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="text-sm font-black text-foreground">Cập nhật</h3>
                  <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
                </div>
                <label className="mb-1.5 block text-[11px] font-bold text-muted-foreground" htmlFor="ticket-status">Trạng thái</label>
                <select id="ticket-status" value={draftStatus} onChange={(event) => setDraftStatus(event.target.value as SupportTicketStatus)}
                  data-testid="select-ticket-status" className="mb-3 h-10 w-full rounded-lg border border-border bg-card px-3 text-sm text-foreground outline-none focus:border-primary/60">
                  {STATUSES.filter((item) => item.value !== "all").map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
                <label className="mb-1.5 block text-[11px] font-bold text-muted-foreground" htmlFor="ticket-priority">Mức độ ưu tiên</label>
                <select id="ticket-priority" value={draftPriority} onChange={(event) => setDraftPriority(event.target.value as SupportTicketPriority)}
                  data-testid="select-ticket-priority" className="mb-3 h-10 w-full rounded-lg border border-border bg-card px-3 text-sm text-foreground outline-none focus:border-primary/60">
                  {PRIORITIES.filter((item) => item.value !== "all").map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
                <label className="mb-1.5 block text-[11px] font-bold text-muted-foreground" htmlFor="ticket-assignee">Người phụ trách</label>
                {agentsQuery.isLoading ? <div className="mb-3 h-10 animate-pulse rounded-lg bg-secondary" data-testid="loading-ticket-agents" /> : agentsQuery.isError ?
                  <div className="mb-3 rounded-lg border border-destructive/20 bg-destructive/5 p-2 text-xs text-destructive" data-testid="error-ticket-agents">
                    Không tải được danh sách nhân viên. <button type="button" onClick={() => void agentsQuery.refetch()} className="font-bold underline" data-testid="button-retry-ticket-agents">Thử lại</button>
                  </div> : <select id="ticket-assignee" value={draftAssignee} onChange={(event) => setDraftAssignee(event.target.value)}
                    data-testid="select-ticket-assignee" className="mb-3 h-10 w-full rounded-lg border border-border bg-card px-3 text-sm text-foreground outline-none focus:border-primary/60">
                    <option value="">Chưa phân công</option>
                    {(agentsQuery.data ?? []).map((agent) => <option key={agent.id} value={agent.id}>{agent.name} · {agent.email}</option>)}
                  </select>}
                <label className="mb-1.5 block text-[11px] font-bold text-muted-foreground" htmlFor="ticket-note">Ghi chú xử lý <span className="font-normal">(không bắt buộc)</span></label>
                <textarea id="ticket-note" value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={2000}
                  placeholder="Ghi lại nội dung cập nhật cho lịch sử ticket"
                  data-testid="textarea-ticket-note"
                  className="w-full resize-y rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground/60 focus:border-primary/60" />
                {updateTicket.isError && <p role="alert" className="mt-3 rounded-lg border border-destructive/25 bg-destructive/5 p-2.5 text-xs text-destructive" data-testid="error-update-ticket">Không thể cập nhật ticket: {errorText(updateTicket.error)}</p>}
                {saveMessage && <p role="status" className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-emerald-300" data-testid="status-update-ticket"><Check className="h-3.5 w-3.5" />{saveMessage}</p>}
                <button type="button" onClick={saveChanges} disabled={updateTicket.isPending}
                  data-testid="button-save-ticket"
                  className="mt-4 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">
                  {updateTicket.isPending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  {updateTicket.isPending ? "Đang lưu…" : "Lưu cập nhật"}
                </button>
                <p className="mt-3 text-[10px] leading-4 text-muted-foreground">Cập nhật được ghi vào lịch sử xử lý của ticket.</p>
              </section>
            </div>
          </div> : null}
        </div>
      </section>

      <Dialog open={createOpen} onOpenChange={(open) => { if (!createTicket.isPending) setCreateOpen(open); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto border-border bg-card sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="font-display text-xl font-black text-foreground">Tạo ticket hỗ trợ</DialogTitle>
            <DialogDescription>Tạo yêu cầu hỗ trợ mới và theo dõi tiến độ xử lý trong danh sách.</DialogDescription>
          </DialogHeader>
          <Form {...createForm}>
            <form onSubmit={submitNewTicket} className="space-y-4" data-testid="form-create-support-ticket">
              <FormField control={createForm.control} name="subject" render={({ field }) => <FormItem>
                <FormLabel>Tiêu đề</FormLabel>
                <FormControl><input {...field} maxLength={180} placeholder="Tóm tắt vấn đề cần hỗ trợ" data-testid="input-ticket-subject" className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary/60" /></FormControl>
                <FormMessage />
              </FormItem>} />
              <FormField control={createForm.control} name="category" render={({ field }) => <FormItem>
                <FormLabel>Danh mục</FormLabel>
                <FormControl><input {...field} maxLength={80} placeholder="Nhập danh mục phù hợp" data-testid="input-ticket-category" className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary/60" /></FormControl>
                <FormMessage />
              </FormItem>} />
              <FormField control={createForm.control} name="priority" render={({ field }) => <FormItem>
                <FormLabel>Mức độ ưu tiên</FormLabel>
                <FormControl><select {...field} data-testid="select-new-ticket-priority" className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary/60">
                  {PRIORITIES.filter((item) => item.value !== "all").map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select></FormControl>
                <FormMessage />
              </FormItem>} />
              <FormField control={createForm.control} name="description" render={({ field }) => <FormItem>
                <FormLabel>Mô tả chi tiết</FormLabel>
                <FormControl><textarea {...field} maxLength={10000} rows={5} placeholder="Mô tả nội dung cần hỗ trợ" data-testid="textarea-ticket-description" className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60" /></FormControl>
                <FormMessage />
              </FormItem>} />
              {createTicket.isError && <div role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-sm text-destructive" data-testid="error-create-support-ticket">
                Không thể tạo ticket: {errorText(createTicket.error)}
              </div>}
              <DialogFooter className="gap-2">
                <button type="button" onClick={() => setCreateOpen(false)} disabled={createTicket.isPending} data-testid="button-cancel-create-ticket"
                  className="rounded-lg border border-border bg-secondary px-4 py-2.5 text-sm font-semibold text-foreground disabled:opacity-50">Hủy</button>
                <button type="submit" disabled={createTicket.isPending} data-testid="button-submit-support-ticket"
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-50">
                  {createTicket.isPending && <LoaderCircle className="h-4 w-4 animate-spin" />}{createTicket.isPending ? "Đang tạo…" : "Tạo ticket"}
                </button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
