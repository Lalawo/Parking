import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle, Check, Clock3, Headset, LoaderCircle, MessageSquareText,
  Plus, RefreshCw, Search, UserRound,
} from "lucide-react";
import {
  getGetSupportTicketQueryKey,
  getListSupportTicketsQueryKey,
  useCreateSupportTicket,
  useGetSupportTicket,
  useListSupportTickets,
} from "@workspace/api-client-react";
import type { SupportTicketInput, SupportTicketPriority, SupportTicketStatus } from "@workspace/api-client-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Form, FormControl, FormField, FormItem, FormLabel, FormMessage,
} from "@/components/ui/form";
import LocalCoreDeployments from "@/pages/tech/local-core-deployments";
import { useAuthStore } from "@/store/auth-store";

const requestSchema = z.object({
  subject: z.string().trim().min(3, "Tiêu đề cần có ít nhất 3 ký tự.").max(180, "Tiêu đề tối đa 180 ký tự."),
  description: z.string().trim().min(1, "Vui lòng mô tả vấn đề.").max(10000, "Mô tả tối đa 10.000 ký tự."),
  category: z.string().trim().min(1, "Vui lòng nhập danh mục.").max(80, "Danh mục tối đa 80 ký tự."),
  priority: z.enum(["low", "normal", "high", "urgent"]),
});
type RequestFormValues = z.infer<typeof requestSchema>;
const STATUSES: { value: SupportTicketStatus | "all"; label: string }[] = [
  { value: "all", label: "Tất cả trạng thái" }, { value: "open", label: "Mới" },
  { value: "in_progress", label: "Đang xử lý" }, { value: "waiting", label: "Chờ phản hồi" },
  { value: "resolved", label: "Đã giải quyết" }, { value: "closed", label: "Đã đóng" },
];
const PRIORITIES: { value: SupportTicketPriority | "all"; label: string }[] = [
  { value: "all", label: "Tất cả mức độ" }, { value: "urgent", label: "Khẩn cấp" },
  { value: "high", label: "Cao" }, { value: "normal", label: "Thông thường" }, { value: "low", label: "Thấp" },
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

export default function SupportRequestsPage() {
  const queryClient = useQueryClient();
  const role = useAuthStore((state) => state.user?.role);
  const requestTemplate = new URLSearchParams(window.location.search).get("template");
  const isSoftwareChange = requestTemplate === "software-change";
  const template = requestTemplate === "maintenance"
      ? { subject: "Yêu cầu bảo trì thiết bị tại bãi", category: "Bảo trì thiết bị", description: "Local Installation / bãi xe:\nMã thiết bị:\nTriệu chứng và thời điểm:\nCác bước đã kiểm tra:\nẢnh hưởng vận hành / phương án an toàn:" }
      : { subject: "", category: "", description: "" };
  const [statusFilter, setStatusFilter] = useState<SupportTicketStatus | "all">("all");
  const [priorityFilter, setPriorityFilter] = useState<SupportTicketPriority | "all">("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(Boolean(template.subject) && !isSoftwareChange);
  const [createSuccess, setCreateSuccess] = useState("");
  const form = useForm<RequestFormValues>({
    resolver: zodResolver(requestSchema),
    defaultValues: { ...template, priority: "normal" },
  });
  const params = useMemo(() => ({
    ...(statusFilter === "all" ? {} : { status: statusFilter }),
    ...(priorityFilter === "all" ? {} : { priority: priorityFilter }),
    ...(search.trim() ? { search: search.trim() } : {}),
  }), [statusFilter, priorityFilter, search]);
  const listQuery = useListSupportTickets(params);
  const tickets = listQuery.data ?? [];
  const detailQuery = useGetSupportTicket(selectedId ?? 0, {
    query: { enabled: selectedId !== null, queryKey: getGetSupportTicketQueryKey(selectedId ?? 0) },
  });
  const createTicket = useCreateSupportTicket();
  const detail = detailQuery.data;
  const ticket = detail?.ticket;

  useEffect(() => {
    if (selectedId === null && tickets.length) setSelectedId(tickets[0].id);
    else if (selectedId !== null && listQuery.isSuccess && tickets.length > 0 && !tickets.some((item) => item.id === selectedId)) {
      setSelectedId(tickets[0].id);
    }
  }, [selectedId, tickets, listQuery.isSuccess]);

  const submitRequest = form.handleSubmit((values) => {
    createTicket.mutate({ data: values as SupportTicketInput }, {
      onSuccess: async (created) => {
        form.reset();
        setCreateOpen(false);
        setCreateSuccess(`Đã gửi yêu cầu ${created.ticketNumber}.`);
        setSelectedId(created.id);
        setStatusFilter("all");
        setPriorityFilter("all");
        setSearch("");
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getListSupportTicketsQueryKey() }),
          queryClient.invalidateQueries({ queryKey: getGetSupportTicketQueryKey(created.id) }),
        ]);
      },
    });
  });
  const slaIsLate = ticket ? new Date(ticket.slaDueAt).getTime() < Date.now() && !["resolved", "closed"].includes(ticket.status) : false;

  return (
    <div className="space-y-6" data-testid="page-support-requests">
      <header className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
            <Headset className="h-4 w-4" /> Hỗ trợ ParkOS
          </div>
          <h1 className="font-display text-2xl font-black text-foreground sm:text-3xl">Yêu cầu hỗ trợ</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Gửi yêu cầu đến đội ngũ hỗ trợ và theo dõi tiến độ xử lý tại đây.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void listQuery.refetch()} disabled={listQuery.isFetching}
            data-testid="button-refresh-my-support-requests"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-secondary px-4 text-sm font-semibold text-foreground transition-colors hover:bg-secondary/70 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${listQuery.isFetching ? "animate-spin" : ""}`} /> Làm mới
          </button>
          <button type="button" onClick={() => { createTicket.reset(); setCreateOpen(true); }}
            data-testid="button-open-create-support-request"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90">
            <Plus className="h-4 w-4" /> Tạo yêu cầu
          </button>
        </div>
      </header>

      {createSuccess && <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-400/20 bg-emerald-400/5 px-4 py-3 text-sm font-semibold text-emerald-300" data-testid="status-support-request-created">
        <Check className="h-4 w-4" />{createSuccess}
        <button type="button" onClick={() => setCreateSuccess("")} aria-label="Đóng thông báo" data-testid="button-dismiss-request-success" className="ml-auto rounded px-2 py-1 text-xs text-emerald-200 hover:bg-emerald-400/10">Đóng</button>
      </div>}

      {isSoftwareChange && (role === "technical_admin" || role === "super_admin")
        ? <LocalCoreDeployments />
        : isSoftwareChange ? <p role="note" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-muted-foreground">Chỉ kỹ thuật viên được phân công mới có thể đề nghị cập nhật hoặc rollback Local Core. Bạn vẫn có thể gửi yêu cầu hỗ trợ chung bên dưới.</p>
          : null}

      <section className="grid min-h-[600px] grid-cols-1 overflow-hidden rounded-2xl border border-border bg-card lg:grid-cols-[minmax(300px,0.86fr)_minmax(0,1.4fr)]">
        <div className="flex min-h-[440px] flex-col border-b border-border lg:border-b-0 lg:border-r">
          <div className="space-y-3 border-b border-border p-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm theo mã hoặc tiêu đề"
                aria-label="Tìm yêu cầu hỗ trợ" data-testid="input-search-my-requests"
                className="h-10 w-full rounded-xl border border-border bg-background pl-9 pr-3 text-sm text-foreground outline-none transition focus:border-primary/60" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as SupportTicketStatus | "all")}
                aria-label="Lọc yêu cầu theo trạng thái" data-testid="select-filter-my-request-status"
                className="h-9 min-w-0 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary/60">
                {STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
              <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value as SupportTicketPriority | "all")}
                aria-label="Lọc yêu cầu theo mức độ" data-testid="select-filter-my-request-priority"
                className="h-9 min-w-0 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary/60">
                {PRIORITIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </div>
          </div>
          <div className="flex items-center justify-between px-4 py-3">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Yêu cầu của tôi</span>
            <span className="font-mono text-xs text-muted-foreground" data-testid="text-my-request-count">{tickets.length}</span>
          </div>
          <div className="flex-1 space-y-2 overflow-y-auto px-3 pb-3">
            {listQuery.isLoading ? <div className="space-y-2 p-1" aria-label="Đang tải yêu cầu">
              {[0, 1, 2, 3].map((item) => <div key={item} className="h-[90px] animate-pulse rounded-xl bg-secondary/70" />)}
            </div> : listQuery.isError ? <div className="m-1 rounded-xl border border-destructive/25 bg-destructive/5 p-4" data-testid="error-my-support-requests">
              <div className="flex items-center gap-2 text-sm font-semibold text-destructive"><AlertCircle className="h-4 w-4" />Không tải được yêu cầu</div>
              <p className="mt-1 text-xs text-muted-foreground">{errorText(listQuery.error)}</p>
              <button type="button" onClick={() => void listQuery.refetch()} data-testid="button-retry-my-requests" className="mt-3 rounded-lg bg-secondary px-3 py-1.5 text-xs font-bold">Thử lại</button>
            </div> : tickets.length === 0 ? <div className="mx-1 my-3 rounded-xl border border-dashed border-border px-4 py-9 text-center" data-testid="empty-my-support-requests">
              <MessageSquareText className="mx-auto h-8 w-8 text-muted-foreground/50" />
              <p className="mt-3 text-sm font-semibold text-foreground">{statusFilter !== "all" || priorityFilter !== "all" || search.trim() ? "Không có yêu cầu phù hợp" : "Bạn chưa có yêu cầu hỗ trợ"}</p>
              <p className="mt-1 text-xs text-muted-foreground">Tạo yêu cầu mới để trao đổi với đội ngũ hỗ trợ.</p>
            </div> : tickets.map((item) => <button type="button" key={item.id} onClick={() => setSelectedId(item.id)}
              data-testid={`button-select-my-request-${item.id}`} aria-pressed={selectedId === item.id}
              className={`w-full rounded-xl border p-3 text-left transition-colors ${selectedId === item.id ? "border-primary/40 bg-primary/5" : "border-border bg-background/40 hover:bg-secondary/50"}`}>
              <div className="flex items-start justify-between gap-2">
                <span className="font-mono text-[11px] font-bold text-primary" data-testid={`text-my-request-number-${item.id}`}>{item.ticketNumber}</span>
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${STATUS_STYLE[item.status]}`} data-testid={`status-my-request-${item.id}`}>{STATUS_LABELS[item.status]}</span>
              </div>
              <p className="mt-2 line-clamp-2 text-sm font-bold leading-snug text-foreground" data-testid={`text-my-request-subject-${item.id}`}>{item.subject}</p>
              <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>{dateTime(item.createdAt)}</span>
                <span className={`font-bold ${PRIORITY_STYLE[item.priority]}`}>{PRIORITY_LABELS[item.priority]}</span>
              </div>
            </button>)}
          </div>
        </div>

        <div className="min-w-0">
          {selectedId === null ? <div className="flex min-h-[420px] h-full flex-col items-center justify-center px-6 text-center" data-testid="empty-my-request-selection">
            <MessageSquareText className="h-10 w-10 text-muted-foreground/40" />
            <p className="mt-3 text-sm font-bold text-foreground">Chọn yêu cầu để xem tiến độ</p>
            <p className="mt-1 text-xs text-muted-foreground">Chi tiết và lịch sử phản hồi sẽ hiển thị tại đây.</p>
          </div> : detailQuery.isLoading ? <div className="space-y-4 p-6" aria-label="Đang tải chi tiết yêu cầu">
            <div className="h-8 w-1/2 animate-pulse rounded bg-secondary" /><div className="h-24 animate-pulse rounded-xl bg-secondary" /><div className="h-48 animate-pulse rounded-xl bg-secondary" />
          </div> : detailQuery.isError ? <div className="m-5 rounded-xl border border-destructive/25 bg-destructive/5 p-5" data-testid="error-my-request-detail">
            <div className="flex items-center gap-2 font-bold text-destructive"><AlertCircle className="h-4 w-4" />Không tải được chi tiết yêu cầu</div>
            <p className="mt-2 text-sm text-muted-foreground">{errorText(detailQuery.error)}</p>
            <button type="button" onClick={() => void detailQuery.refetch()} data-testid="button-retry-my-request-detail" className="mt-4 rounded-lg bg-secondary px-3 py-2 text-xs font-bold">Thử tải lại</button>
          </div> : ticket ? <div className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold text-primary" data-testid={`text-request-number-detail-${ticket.id}`}>{ticket.ticketNumber}</span>
              <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${STATUS_STYLE[ticket.status]}`} data-testid={`status-request-detail-${ticket.id}`}>{STATUS_LABELS[ticket.status]}</span>
              <span className={`text-xs font-bold ${PRIORITY_STYLE[ticket.priority]}`} data-testid={`priority-request-detail-${ticket.id}`}>{PRIORITY_LABELS[ticket.priority]} ưu tiên</span>
            </div>
            <h2 className="mt-3 font-display text-xl font-black leading-tight text-foreground sm:text-2xl" data-testid={`text-my-request-detail-subject-${ticket.id}`}>{ticket.subject}</h2>
            <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-muted-foreground" data-testid={`text-my-request-description-${ticket.id}`}>{ticket.description}</p>
            <div className="mt-5 grid grid-cols-1 gap-x-6 gap-y-3 border-y border-border py-4 text-xs sm:grid-cols-2">
              <div className="flex items-center gap-2 text-muted-foreground"><UserRound className="h-4 w-4 shrink-0 text-primary" /><span>Người gửi: <strong className="text-foreground">{ticket.requesterName}</strong></span></div>
              <div className="flex items-center gap-2 text-muted-foreground"><Clock3 className="h-4 w-4 shrink-0 text-primary" /><span>SLA: <strong className={slaIsLate ? "text-rose-300" : "text-foreground"} data-testid={`text-my-request-sla-${ticket.id}`}>{dateTime(ticket.slaDueAt)}{slaIsLate ? " · Quá hạn" : ""}</strong></span></div>
              <div className="text-muted-foreground">Danh mục: <strong className="text-foreground">{ticket.category}</strong></div>
              <div className="text-muted-foreground">Ngày tạo: <strong className="text-foreground">{dateTime(ticket.createdAt)}</strong></div>
              {ticket.resolvedAt && <div className="text-muted-foreground sm:col-span-2">Đã giải quyết: <strong className="text-foreground">{dateTime(ticket.resolvedAt)}</strong></div>}
            </div>
            <section className="mt-5">
              <h3 className="mb-4 flex items-center gap-2 text-sm font-black text-foreground"><Clock3 className="h-4 w-4 text-primary" />Lịch sử cập nhật</h3>
              {detail?.events.length ? <ol className="space-y-0" data-testid="list-my-request-events">
                {detail.events.map((event, index) => <li key={event.id} className="relative flex gap-3 pb-5 last:pb-0" data-testid={`event-my-request-${event.id}`}>
                  {index < detail.events.length - 1 && <span className="absolute bottom-0 left-[5px] top-3 w-px bg-border" />}
                  <span className="relative mt-1 h-3 w-3 shrink-0 rounded-full border-2 border-primary bg-card" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <p className="text-xs font-bold text-foreground">{event.actorName} <span className="font-medium text-muted-foreground">{event.action}</span></p>
                      <time className="text-[10px] text-muted-foreground">{dateTime(event.createdAt)}</time>
                    </div>
                    {(event.fromValue || event.toValue) && <p className="mt-1 text-xs text-muted-foreground">{event.fromValue || "—"} <span aria-hidden="true">→</span> {event.toValue || "—"}</p>}
                    {event.note && <p className="mt-1 rounded-lg bg-secondary/70 px-3 py-2 text-xs leading-5 text-muted-foreground">{event.note}</p>}
                  </div>
                </li>)}
              </ol> : <div className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground" data-testid="empty-my-request-events">Chưa có cập nhật nào.</div>}
            </section>
          </div> : null}
        </div>
      </section>

      <Dialog open={createOpen} onOpenChange={(open) => { if (!createTicket.isPending) setCreateOpen(open); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto border-border bg-card sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="font-display text-xl font-black text-foreground">Tạo yêu cầu hỗ trợ</DialogTitle>
            <DialogDescription>Chia sẻ vấn đề cần hỗ trợ. Đội ngũ sẽ phản hồi trong ticket này.</DialogDescription>
          </DialogHeader>
          <Form {...form}>
            <form onSubmit={submitRequest} className="space-y-4" data-testid="form-create-support-request">
              <FormField control={form.control} name="subject" render={({ field }) => <FormItem>
                <FormLabel>Tiêu đề</FormLabel>
                <FormControl><input {...field} maxLength={180} placeholder="Tóm tắt vấn đề cần hỗ trợ" data-testid="input-request-subject" className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary/60" /></FormControl>
                <FormMessage />
              </FormItem>} />
              <FormField control={form.control} name="category" render={({ field }) => <FormItem>
                <FormLabel>Danh mục</FormLabel>
                <FormControl><input {...field} maxLength={80} placeholder="Nhập danh mục phù hợp" data-testid="input-request-category" className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary/60" /></FormControl>
                <FormMessage />
              </FormItem>} />
              <FormField control={form.control} name="priority" render={({ field }) => <FormItem>
                <FormLabel>Mức độ ưu tiên</FormLabel>
                <FormControl><select {...field} data-testid="select-request-priority" className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary/60">
                  {PRIORITIES.filter((item) => item.value !== "all").map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select></FormControl>
                <FormMessage />
              </FormItem>} />
              <FormField control={form.control} name="description" render={({ field }) => <FormItem>
                <FormLabel>Mô tả chi tiết</FormLabel>
                <FormControl><textarea {...field} maxLength={10000} rows={5} placeholder="Mô tả nội dung, thời điểm xảy ra và các bước đã thử" data-testid="textarea-request-description" className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60" /></FormControl>
                <FormMessage />
              </FormItem>} />
              {createTicket.isError && <div role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-sm text-destructive" data-testid="error-create-support-request">
                Không thể gửi yêu cầu: {errorText(createTicket.error)}
              </div>}
              <DialogFooter className="gap-2">
                <button type="button" onClick={() => setCreateOpen(false)} disabled={createTicket.isPending} data-testid="button-cancel-create-request"
                  className="rounded-lg border border-border bg-secondary px-4 py-2.5 text-sm font-semibold text-foreground disabled:opacity-50">Hủy</button>
                <button type="submit" disabled={createTicket.isPending} data-testid="button-submit-support-request"
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-50">
                  {createTicket.isPending && <LoaderCircle className="h-4 w-4 animate-spin" />}{createTicket.isPending ? "Đang gửi…" : "Gửi yêu cầu"}
                </button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
