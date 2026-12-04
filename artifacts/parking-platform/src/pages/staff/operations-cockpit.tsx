import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity, ArrowDownToLine, ArrowUpFromLine, Camera, CarFront, Check, CircleAlert, CircleDollarSign,
  Clock3, RefreshCw, ShieldCheck, VideoOff,
} from "lucide-react";
import {
  getListAnprEventsQueryKey,
  getListParkingLotsQueryKey,
  getListParkingSessionsQueryKey,
  useListAnprEvents,
  useListParkingLots,
  useListParkingSessions,
  type AnprEvent,
  type ParkingLot,
} from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";
import { Link } from "wouter";
import { StaffWorkflowNav } from "@/components/staff/StaffWorkflowNav";

const timeFormat = new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "medium" });

function imageSrc(imageUrl: string) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|\/)/i.test(imageUrl)) return imageUrl;
  const base = import.meta.env.BASE_URL.endsWith("/") ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`;
  return `${base}${imageUrl.replace(/^\.?\//, "")}`;
}

function directionOf(eventType: string): "entry" | "exit" | null {
  const value = eventType.trim().toLocaleLowerCase("vi");
  if (value.includes("entry") || value === "in" || value.includes("vao") || value.includes("vào")) return "entry";
  if (value.includes("exit") || value === "out" || value.includes("ra")) return "exit";
  return null;
}

function laneOf(cameraName: string): number | null {
  const match = cameraName.match(/(?:lane|lan|làn|entry|exit|vào|ra)[\s._-]*0*(\d+)/iu);
  return match ? Number(match[1]) : null;
}

function normalizePlate(value: string) {
  return value.normalize("NFKC").toLocaleUpperCase("vi").replace(/[^A-Z0-9]/g, "");
}

function laneCount(lot: ParkingLot | undefined, direction: "entry" | "exit") {
  if (!lot) return 0;
  const persisted = direction === "entry" ? lot.entryLaneCount : lot.exitLaneCount;
  return Number.isFinite(persisted) && persisted >= 0 ? persisted : 0;
}

type SessionPaymentStatus = {
  sessionId: number;
  transactionId: number | null;
  paymentOrderId: number | null;
  paymentMethod: "cash" | "qr" | null;
  transactionStatus: string | null;
  paymentStatus: string;
  amount: number | null;
  updatedAt: string | null;
};

const moneyFormat = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });

function PlateReadout({ label, event, loading }: { label: string; event?: AnprEvent; loading: boolean }) {
  return <article className="relative min-w-0 rounded-xl border border-[#d8d8c9] bg-[#f9f8f1] p-4">
    <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.14em] text-[#65736c]"><span className={`h-2 w-2 rounded-full ${label === "Xe vào" ? "bg-[#c9863d]" : "bg-[#28766c]"}`} />{label}</p>
    {loading ? <div className="mt-3 h-9 w-40 animate-pulse rounded bg-[#e9e8dd]" aria-label="Đang tải biển số" /> : event ? <>
      <p className="mt-2 truncate font-mono text-3xl font-bold tracking-[.08em] text-[#193b38]" data-testid={`latest-plate-${label === "Xe vào" ? "entry" : "exit"}`}>{event.plateNumber}</p>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#727d76]">
        <span>{event.cameraName}</span><span aria-hidden="true">·</span>
        <time dateTime={event.processedAt}>{timeFormat.format(new Date(event.processedAt))}</time>
      </p>
    </> : <p className="mt-3 text-sm text-[#7a817b]">Đang chờ sự kiện nhận diện</p>}
  </article>;
}

function CameraPosition({ direction, lane, event }: { direction: "entry" | "exit"; lane: number; event?: AnprEvent }) {
  const directionLabel = direction === "entry" ? "Vào" : "Ra";
  return <div className="flex flex-col overflow-hidden rounded-xl border border-[#d9d8cd] bg-[#f8f7f0]" data-testid={`camera-position-${direction}-${lane}-anpr`}>
    <div className="flex items-center justify-between gap-2 border-b border-[#e5e3d8] px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#dfe9e2] text-[#28675e]"><Camera className="h-3.5 w-3.5" /></span>
         <div className="min-w-0"><p className="text-xs font-bold text-[#213d39]">Làn {lane} · ANPR</p><p className="truncate text-[10px] text-[#78827b]">{event?.cameraName ?? "Chưa có ảnh sự kiện"}</p></div>
      </div>
      <span className="rounded-full bg-[#e8eee8] px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-[#42665d]">Ảnh nhận diện</span>
    </div>
    {event?.imageUrl ? <figure className="relative h-[200px] bg-[#e4e4da] sm:h-[240px] xl:h-[280px]">
      <img src={imageSrc(event.imageUrl)} alt={`Ảnh ANPR biển số ${event.plateNumber}`} loading="lazy" className="h-full w-full object-cover" />
      <figcaption className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-[#143431]/85 px-3 py-2 text-xs text-[#f6f4e9]">
        <span className="font-mono font-bold tracking-wider">{event.plateNumber}</span>
        <span className="tabular-nums">{event.confidence.toFixed(1)}%</span>
      </figcaption>
    </figure> : <div className="flex h-[200px] flex-col items-center justify-center gap-2 bg-[#eeede4] px-4 text-center sm:h-[240px] xl:h-[280px]">
      <Camera className="h-5 w-5 text-[#89938b]" />
      <p className="text-xs font-semibold text-[#68756d]">Chưa có ảnh sự kiện ANPR</p>
      <p className="text-[10px] text-[#8b9189]">Ảnh sẽ xuất hiện khi hệ thống ghi nhận sự kiện có ảnh.</p>
    </div>}
    <p className="flex min-h-[32px] items-center px-3 py-2 text-[10px] text-[#7c857d]">
      {event ? <><time dateTime={event.processedAt}>{timeFormat.format(new Date(event.processedAt))}</time> · {directionLabel}</> : "Chưa có sự kiện ANPR"}
    </p>
  </div>;
}

function UnavailablePosition({ direction, lane }: { direction: "entry" | "exit"; lane: number }) {
  return <div className="flex flex-col overflow-hidden rounded-xl border border-[#d9d8cd] bg-[#f8f7f0]" data-testid={`camera-position-${direction}-${lane}-overview`}>
    <div className="flex items-center justify-between gap-2 border-b border-[#e5e3d8] px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#e5e7df] text-[#69776e]"><VideoOff className="h-3.5 w-3.5" /></span>
        <div className="min-w-0"><p className="text-xs font-bold text-[#213d39]">Làn {lane} · Giám sát</p><p className="truncate text-[10px] text-[#78827b]">Camera toàn cảnh</p></div>
      </div>
      <span className="rounded-full bg-[#eeede4] px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-[#79827a]">Luồng chưa khả dụng</span>
    </div>
    <div className="flex h-[200px] flex-col items-center justify-center gap-2 bg-[#eeede4] px-4 text-center sm:h-[240px] xl:h-[280px]">
      <VideoOff className="h-5 w-5 text-[#89938b]" />
      <p className="text-xs font-semibold text-[#68756d]">Luồng trực tiếp chưa khả dụng</p>
      <p className="text-[10px] text-[#8b9189]">Kích thước khung hình đồng nhất với camera ANPR.</p>
    </div>
    <p className="flex min-h-[32px] items-center px-3 py-2 text-[10px] text-[#7c857d]">Chưa có kết nối video</p>
  </div>;
}

function DirectionColumn({ direction, count, events }: {
  direction: "entry" | "exit";
  count: number;
  events: AnprEvent[];
}) {
  const isEntry = direction === "entry";
  const Icon = isEntry ? ArrowDownToLine : ArrowUpFromLine;
  return <section className="overflow-hidden rounded-2xl border border-[#d6d7ca] bg-[#efeee5]" aria-label={isEntry ? "Làn xe vào" : "Làn xe ra"}>
    <header className={`flex items-center justify-between gap-3 border-b border-[#dad9ce] px-4 py-3.5 ${isEntry ? "bg-[#e9eadf]" : "bg-[#e5ebe4]"}`}>
      <div className="flex items-center gap-3">
        <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${isEntry ? "bg-[#f3dfc3] text-[#87531f]" : "bg-[#d4e5dc] text-[#28665a]"}`}><Icon className="h-5 w-5" /></span>
        <div><h2 className="font-display text-lg font-bold text-[#203b37]">{isEntry ? "Xe vào" : "Xe ra"}</h2><p className="text-xs text-[#727d75]">{count} {count === 1 ? "làn được cấu hình" : "làn được cấu hình"}</p></div>
      </div>
      <span className="rounded-full border border-[#d0d2c7] bg-[#f8f7f0] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[.1em] text-[#68766d]">{isEntry ? "Entry" : "Exit"}</span>
    </header>
    <div className="space-y-3 p-3">
      {count === 0 ? <div className="rounded-xl border border-dashed border-[#d1d0c5] bg-[#f8f7f0] px-4 py-7 text-center text-sm text-[#7a827b]">Chưa cấu hình làn {isEntry ? "vào" : "ra"} cho bãi này.</div> : Array.from({ length: count }, (_, index) => index + 1).map((lane) =>
        <div key={`lane-${direction}-${lane}`} className="space-y-3">
          <CameraPosition direction={direction} lane={lane} event={events.find((item) => directionOf(item.eventType) === direction && laneOf(item.cameraName) === lane)} />
          <UnavailablePosition direction={direction} lane={lane} />
        </div>
      )}
    </div>
  </section>;
}

export default function StaffOperationsCockpit() {
  const user = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.token);
  const lotId = user?.role === "staff" && user.parkingLotId ? user.parkingLotId : undefined;
  const lotsQuery = useListParkingLots(undefined, {
    query: { queryKey: getListParkingLotsQueryKey(), enabled: user?.role === "staff", refetchInterval: 300_000 },
  });
  const lot = lotsQuery.data?.find((item) => item.id === lotId);
  const eventParams = useMemo(() => ({ lotId, page: 1, pageSize: 100 }), [lotId]);
  const eventsQuery = useListAnprEvents(eventParams, {
    query: {
      queryKey: getListAnprEventsQueryKey(eventParams),
      enabled: user?.role === "staff" && lotId !== undefined && lot !== undefined,
      refetchInterval: 8_000,
      refetchIntervalInBackground: false,
    },
  });
  const sessionParams = useMemo(() => ({ lotId, status: "active" as const }), [lotId]);
  const sessionsQuery = useListParkingSessions(sessionParams, {
    query: {
      queryKey: getListParkingSessionsQueryKey(sessionParams),
      enabled: user?.role === "staff" && lotId !== undefined && lot !== undefined,
      refetchInterval: 8_000,
      refetchIntervalInBackground: false,
      refetchOnMount: "always",
    },
  });
  const events = eventsQuery.data?.items ?? [];
  const latestByDirection = useMemo(() => {
    const sorted = [...events].sort((a, b) => new Date(b.processedAt).getTime() - new Date(a.processedAt).getTime());
    return {
      entry: sorted.find((event) => directionOf(event.eventType) === "entry"),
      exit: sorted.find((event) => directionOf(event.eventType) === "exit"),
    };
  }, [events]);
  const entryCount = laneCount(lot, "entry");
  const exitCount = laneCount(lot, "exit");
  const bothSidesReady = Boolean(latestByDirection.entry?.plateNumber.trim() && latestByDirection.exit?.plateNumber.trim());
  const platesMatch = bothSidesReady && normalizePlate(latestByDirection.entry!.plateNumber) === normalizePlate(latestByDirection.exit!.plateNumber);
  const matchingSessions = platesMatch
    ? (sessionsQuery.data ?? []).filter((session) =>
      normalizePlate(session.plateNumber) === normalizePlate(latestByDirection.exit!.plateNumber) && session.status === "active")
    : [];
  const matchedSession = matchingSessions.length === 1 ? matchingSessions[0] : undefined;
  const paymentStatusQuery = useQuery({
    queryKey: ["operator-session-payment-status", user?.id, matchedSession?.id],
    enabled: user?.role === "staff" && Boolean(token && matchedSession),
    queryFn: async () => {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-sessions/${matchedSession!.id}/payment-status`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      const status = await response.json() as SessionPaymentStatus & { error?: string };
      if (!response.ok) throw new Error(status.error ?? "Không tải được trạng thái thanh toán.");
      return status;
    },
    refetchInterval: 4_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const paymentStatus = paymentStatusQuery.data;

  return <main className="mx-auto max-w-[1500px] space-y-5 pb-8" data-testid="page-operations-center">
    <header className="relative overflow-hidden rounded-2xl border border-[#cbd2c5] bg-[#e8ece2] px-5 py-5 shadow-sm sm:px-7 sm:py-6">
      <div className="pointer-events-none absolute -right-12 -top-24 h-64 w-64 rounded-full border border-[#8ca193]/30" />
      <div className="pointer-events-none absolute -right-2 -top-12 h-44 w-44 rounded-full border border-[#8ca193]/20" />
      <div className="relative flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.2em] text-[#477267]"><Activity className="h-3.5 w-3.5" />ParkOS · Local Operator</p>
          <h1 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-[#1b3834] sm:text-3xl">Màn hình vận hành</h1>
          <p className="mt-1 text-sm text-[#68766e]">{lotsQuery.isLoading ? "Đang xác định bãi được phân công…" : lot?.name ?? (lotId ? `Bãi #${lotId}` : "Chưa được gán bãi xe")}<span className="mx-2 text-[#9da59b]">/</span>Giám sát làn và đối chiếu biển số</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#c8d8cc] bg-[#f2f6ee] px-3 py-1.5 text-[11px] font-bold text-[#3d6a57]"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#398363]" />ANPR 8 giây · thanh toán 4 giây</span>
          <button type="button" onClick={() => { void lotsQuery.refetch(); if (lot) void eventsQuery.refetch(); void sessionsQuery.refetch(); void paymentStatusQuery.refetch(); }} className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#c9d0c4] bg-[#f8f7f0] px-3 text-xs font-bold text-[#344d45] transition-colors hover:bg-white/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4c8072]" data-testid="button-refresh-operator">
            <RefreshCw className={`h-3.5 w-3.5 ${lotsQuery.isFetching || eventsQuery.isFetching || sessionsQuery.isFetching || paymentStatusQuery.isFetching ? "animate-spin" : ""}`} />Làm mới
          </button>
        </div>
      </div>
    </header>
    <StaffWorkflowNav current="/staff/operations-center" />

    {(lotsQuery.isError || eventsQuery.isError) && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#dcaea5] bg-[#f8e8e4] px-4 py-3 text-sm text-[#963e32]" role="alert" data-testid="operator-api-error">
      <span>{lotsQuery.isError ? "Không tải được bãi được phân công." : "Không tải được sự kiện ANPR trong phạm vi bãi này."}</span>
      <button type="button" onClick={() => { if (lotsQuery.isError) void lotsQuery.refetch(); if (eventsQuery.isError) void eventsQuery.refetch(); }} className="font-bold underline underline-offset-2" data-testid="button-retry-operator">Thử lại</button>
    </div>}
    {!lotsQuery.isLoading && !lotsQuery.isError && !lot && <div className="rounded-xl border border-dashed border-[#d5ccad] bg-[#f5f1df] p-4 text-sm text-[#75633c]" role="status" data-testid="operator-lot-empty">
      <div className="flex items-center gap-2 font-bold"><CircleAlert className="h-4 w-4" />Chưa xác định được bãi tác nghiệp</div>
      <p className="mt-1">Tài khoản chưa có bãi trong phạm vi được cấp. Camera và sự kiện ANPR không được truy vấn ngoài phạm vi này.</p>
    </div>}
    {eventsQuery.isLoading && <div className="rounded-xl border border-[#d8d8c9] bg-[#f4f3eb] p-3 text-xs text-[#748078]" role="status" data-testid="operator-events-loading"><span className="inline-block h-3 w-3 animate-pulse rounded-full bg-[#94ad9d]" /> <span className="ml-2">Đang đồng bộ sự kiện ANPR…</span></div>}
    {!eventsQuery.isLoading && !eventsQuery.isError && events.length === 0 && lot && <div className="rounded-xl border border-dashed border-[#d5d4c8] bg-[#f5f4ed] px-4 py-3 text-sm text-[#777f77]" data-testid="operator-events-empty">
      Chưa có sự kiện ANPR được ghi nhận trong phạm vi bãi. Biển số vào và ra sẽ hiển thị sau khi có sự kiện thật.
    </div>}

    {lotsQuery.isLoading ? <section className="grid gap-4 lg:grid-cols-2" aria-label="Đang tải sơ đồ camera">
      {[0, 1].map((column) => <div key={column} className="space-y-3 rounded-2xl border border-[#d6d7ca] bg-[#efeee5] p-4"><div className="h-10 w-44 animate-pulse rounded-lg bg-[#e1e1d5]" />{[0, 1, 2].map((line) => <div key={line} className="h-40 animate-pulse rounded-xl bg-[#e4e3d8]" />)}</div>)}
    </section> : lot ? <section className="grid items-start gap-4 lg:grid-cols-2" aria-label="Camera theo hướng di chuyển" data-testid="operator-lane-columns">
      <DirectionColumn direction="entry" count={entryCount} events={events} />
      <DirectionColumn direction="exit" count={exitCount} events={events} />
    </section> : null}

    {lot && <section className="grid gap-2 rounded-2xl border border-[#d6d7ca] bg-[#e8ece2] p-4 sm:grid-cols-[1fr_auto_1fr] sm:items-center" aria-label="Đối chiếu biển số vào và ra" data-testid="operator-plate-comparison">
      <PlateReadout label="Xe vào" event={latestByDirection.entry} loading={eventsQuery.isLoading} />
      <div className="flex items-center justify-center py-1 sm:px-2">
        {!bothSidesReady ? <span className="inline-flex min-w-[112px] items-center justify-center gap-2 rounded-full border border-[#d4d4c9] bg-[#f2f1e9] px-3 py-2 text-xs font-bold text-[#737b74]"><Clock3 className="h-3.5 w-3.5" />Đang chờ</span>
          : platesMatch ? <span className="inline-flex min-w-[112px] items-center justify-center gap-2 rounded-full border border-[#b5d1bd] bg-[#e2f0e4] px-3 py-2 text-xs font-extrabold text-[#26704b]" data-testid="plate-match-status"><Check className="h-3.5 w-3.5" />OK</span>
            : <span className="inline-flex min-w-[112px] items-center justify-center gap-2 rounded-full border border-[#e8bdb5] bg-[#f8e8e4] px-3 py-2 text-xs font-extrabold text-[#ae4235]" data-testid="plate-match-status"><CircleAlert className="h-3.5 w-3.5" />Sai</span>}
      </div>
      <PlateReadout label="Xe ra" event={latestByDirection.exit} loading={eventsQuery.isLoading} />
    </section>}

    {lot && <section className="rounded-2xl border border-[#d6d7ca] bg-[#f8f7f0] p-4" aria-label="Thanh toán và xác nhận xe ra" data-testid="operator-exit-payment">
      {!platesMatch ? <div className="flex items-center gap-2 text-sm font-semibold text-[#9a493d]"><CircleAlert className="h-4 w-4" />Chỉ xử lý thanh toán khi biển số vào và ra khớp.</div>
        : sessionsQuery.isLoading ? <p className="text-sm text-[#68766e]" role="status">Đang xác minh phiên xe đang hoạt động…</p>
          : sessionsQuery.isError ? <p className="text-sm text-[#9a493d]" role="alert">Không xác minh được phiên xe; tạm khóa thao tác cho xe ra.</p>
            : matchedSession ? <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <p className="flex items-center gap-2 text-sm font-bold text-[#26704b]"><Check className="h-4 w-4" />Màn hình thanh toán · biển số đã khớp phiên đang hoạt động</p>
                <p className="mt-1 text-xs text-[#68766e]">Phiên #{matchedSession.id} · {matchedSession.plateNumber} · Chế độ bãi: {lot.paymentMode === "cash_qr" ? "Tiền mặt hoặc QR" : lot.paymentMode === "cash" ? "Tiền mặt" : "QR"}.</p>
                <p className="mt-1 text-xs font-semibold text-[#68766e]">Bước 1: xác nhận khoản thu. Bước 2: chỉ sau khi thanh toán thành công mới cho phép mở barie.</p>
              </div>
              {paymentStatusQuery.isLoading && <p className="text-xs text-[#68766e]" role="status" data-testid="payment-status-loading">Đang kiểm tra trạng thái thanh toán…</p>}
              {paymentStatusQuery.isError && !paymentStatus && <div className="flex flex-wrap items-center gap-2 text-xs text-[#9a493d]" role="alert" data-testid="payment-status-error">
                <span>Không kiểm tra được trạng thái; tạm khóa nút thu để tránh ghi nhận trùng.</span>
                <button type="button" onClick={() => void paymentStatusQuery.refetch()} className="font-bold underline underline-offset-2" data-testid="button-retry-payment-status">Thử lại</button>
              </div>}
              {paymentStatus?.paymentStatus === "succeeded" && <p className="inline-flex items-center gap-2 rounded-full border border-[#b5d1bd] bg-[#e2f0e4] px-3 py-2 text-sm font-bold text-[#26704b]" role="status" data-testid="payment-status-succeeded">
                <Check className="h-4 w-4" />Đã thanh toán{paymentStatus.amount !== null ? ` · ${moneyFormat.format(paymentStatus.amount)}` : ""}
              </p>}
              {paymentStatus?.paymentStatus === "pending" && <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-[#e4d2a7] bg-[#f5f1df] px-3 py-2 text-xs font-bold text-[#75633c]" role="status" data-testid="payment-status-pending">Đang chờ xác nhận</span>
                {paymentStatus.paymentMethod && <Link href={`/staff/exit?plate=${encodeURIComponent(matchedSession.plateNumber)}&method=${paymentStatus.paymentMethod}`} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[#245f53] px-3 py-2 text-sm font-bold text-white transition-colors hover:bg-[#194b41]" data-testid="button-continue-pending-payment">
                  Tiếp tục xử lý
                </Link>}
              </div>}
              {paymentStatus && paymentStatus.paymentStatus !== "succeeded" && paymentStatus.paymentStatus !== "pending" && !paymentStatusQuery.isLoading && <div className="flex flex-wrap gap-2">
                {(lot.paymentMode === "cash" || lot.paymentMode === "cash_qr") && <Link href={`/staff/exit?plate=${encodeURIComponent(matchedSession.plateNumber)}&method=cash`} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#d8bc82] bg-[#f5eedb] px-3 py-2 text-sm font-bold text-[#765521] transition-colors hover:bg-[#efe4c6]" data-testid="button-cash-payment">
                  <CircleDollarSign className="h-4 w-4" />Tiền mặt
                </Link>}
                {(lot.paymentMode === "qr" || lot.paymentMode === "cash_qr") && <Link href={`/staff/exit?plate=${encodeURIComponent(matchedSession.plateNumber)}&method=qr`} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[#245f53] px-3 py-2 text-sm font-bold text-white transition-colors hover:bg-[#194b41]" data-testid="button-qr-payment">
                  <CircleDollarSign className="h-4 w-4" />Thanh toán QR
                </Link>}
              </div>}
            </div>
            : <p className="text-sm text-[#8a6234]">Biển số khớp nhưng không tìm thấy duy nhất một phiên đang hoạt động. Hệ thống không mở luồng thanh toán hoặc cho xe ra.</p>}
      <p className="mt-3 rounded-lg border border-[#e1d2ae] bg-[#f5f1df] px-3 py-2 text-xs leading-relaxed text-[#75633c]">
        Device Gateway chưa kết nối: ParkOS không tự gửi lệnh mở barie. Sau khi xác minh thanh toán, quyền ra vẫn qua quy trình xác nhận thủ công.
      </p>
    </section>}

    {lot && <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#d4d5ca] px-1 pt-3 text-[11px] text-[#788178]">
      <span className="flex items-center gap-2"><ShieldCheck className="h-3.5 w-3.5 text-[#53806e]" />Dữ liệu giới hạn theo bãi được gán cho tài khoản</span>
      <span className="inline-flex items-center gap-1.5"><CarFront className="h-3.5 w-3.5" />{entryCount} làn vào · {exitCount} làn ra · {entryCount + exitCount} làn</span>
    </footer>}
  </main>;
}
