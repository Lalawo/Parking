import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import {
  getLookupParkingSessionsForStaffQueryKey,
  useLookupParkingSessionsForStaff,
  type ParkingSessionLookupResult,
} from "@workspace/api-client-react";
import { ArrowRight, Car, Clock3, Search, Ticket } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StaffWorkflowNav } from "@/components/staff/StaffWorkflowNav";
import { useAuthStore } from "@/store/auth-store";

const dateTime = new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" });
const vehicleLabels: Record<ParkingSessionLookupResult["vehicleType"], string> = {
  car: "Ô tô",
  motorbike: "Xe máy",
  truck: "Xe tải",
};

export default function StaffVehicleLookup() {
  const { user } = useAuthStore();
  const [, setLocation] = useLocation();
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get("q")?.trim() ?? "");
  const [input, setInput] = useState(query);
  useEffect(() => {
    const syncFromUrl = () => {
      const value = new URLSearchParams(window.location.search).get("q")?.trim() ?? "";
      setQuery(value);
      setInput(value);
    };
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, []);
  useEffect(() => setInput(query), [query]);
  const lookup = useLookupParkingSessionsForStaff(
    { q: query },
    {
      query: {
        queryKey: getLookupParkingSessionsForStaffQueryKey({ q: query }),
        enabled: user?.role === "staff" && !!query,
        retry: false,
      },
    },
  );

  const navigateToQuery = (value: string) => {
    setQuery(value);
    setInput(value);
    setLocation(`/staff/lookup?q=${encodeURIComponent(value)}`);
  };

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = input.trim();
    if (value.length < 2) return;
    navigateToQuery(value);
  };

  return <div className="mx-auto max-w-6xl space-y-5" data-testid="staff-vehicle-lookup">
    <header className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
      <p className="text-[11px] font-bold uppercase tracking-[.17em] text-primary">Local Operator · Tác nghiệp tại bãi</p>
      <h1 className="mt-2 flex items-center gap-2 font-display text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
        <Search className="h-7 w-7 text-primary" aria-hidden="true" />Tra cứu xe &amp; lượt gửi
      </h1>
      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
        Tìm trong bãi được phân công bằng biển số, mã phiên hoặc mã vé. Kết quả chỉ hiển thị thông tin phục vụ tác nghiệp, không có thông tin liên hệ khách hàng.
      </p>
    </header>
    <StaffWorkflowNav current="/staff/lookup" />

    <section className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-6">
      <form className="flex flex-col gap-3 sm:flex-row" onSubmit={submitSearch} role="search">
        <label className="sr-only" htmlFor="staff-vehicle-search">Biển số, mã phiên hoặc mã vé</label>
        <Input
          id="staff-vehicle-search"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Nhập biển số, mã phiên hoặc mã vé"
          minLength={2}
          maxLength={80}
          autoComplete="off"
          data-testid="staff-vehicle-search-input"
        />
        <Button type="submit" disabled={input.trim().length < 2 || lookup.isFetching} data-testid="staff-vehicle-search-submit">
          <Search aria-hidden="true" />Tra cứu
        </Button>
      </form>
      {!user?.parkingLotId && <p className="mt-3 text-sm text-amber-700" role="status">Tài khoản chưa được gán bãi xe; không thể tra cứu.</p>}
    </section>

    {lookup.isLoading && <section className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground" role="status" data-testid="staff-lookup-loading">
      <span className="inline-flex items-center gap-2"><Clock3 className="h-4 w-4 animate-pulse" />Đang tìm xe và lượt gửi…</span>
    </section>}
    {lookup.isError && <section className="flex flex-col items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-5 text-sm" role="alert" data-testid="staff-lookup-error">
      <p>Không thể tải kết quả tra cứu. Dữ liệu vẫn được giữ kín cho đến khi bãi xác minh thành công.</p>
      <Button type="button" variant="outline" onClick={() => void lookup.refetch()} data-testid="staff-lookup-retry">Thử lại</Button>
    </section>}
    {!query && <section className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground" data-testid="staff-lookup-prompt">
      Nhập biển số, mã phiên hoặc mã vé để bắt đầu.
    </section>}
    {query && lookup.isSuccess && lookup.data.length === 0 && <section className="rounded-xl border border-border bg-card p-8 text-center" data-testid="staff-lookup-empty">
      <Car className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
      <h2 className="mt-3 font-semibold">Không tìm thấy kết quả</h2>
      <p className="mt-1 text-sm text-muted-foreground">Thử lại bằng biển số, mã phiên hoặc mã vé trong bãi được phân công.</p>
    </section>}
    {lookup.data && lookup.data.length > 0 && <section id="lookup-results" className="overflow-hidden rounded-xl border border-border bg-card shadow-sm" aria-label="Kết quả tra cứu" data-testid="staff-lookup-results">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="font-semibold">Kết quả trong bãi được phân công</h2>
        <span className="text-xs text-muted-foreground">{lookup.data.length} kết quả · thông tin khách được ẩn</span>
      </div>
      <ul className="divide-y divide-border">
        {lookup.data.map((result) => {
          const sessionHref = result.sessionId !== null
            ? `/staff/lookup?q=${encodeURIComponent(String(result.sessionId))}#lookup-results`
            : `/staff/lookup?q=${encodeURIComponent(result.ticketNumber ?? result.plateNumber)}#lookup-results`;
          const isActive = result.sessionStatus === "active";
          return <li key={`${result.sessionId ?? "ticket"}-${result.ticketId ?? result.ticketNumber ?? result.plateNumber}`} className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 font-mono text-base font-bold">
                <Car className="h-4 w-4 text-primary" aria-hidden="true" />{result.plateNumber}
                <span className={`rounded-full px-2 py-0.5 font-sans text-xs ${isActive ? "bg-emerald-500/10 text-emerald-700" : "bg-muted text-muted-foreground"}`}>
                  {result.sessionStatus === "active" ? "Đang gửi" : result.sessionStatus === "completed" ? "Đã kết thúc" : "Chỉ có thông tin vé"}
                </span>
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {vehicleLabels[result.vehicleType]}{result.zone ? ` · ${result.zone}` : ""}
                {result.sessionId !== null ? ` · Phiên #${result.sessionId}` : ""}
                {result.ticketNumber ? ` · Vé ${result.ticketNumber}` : ""}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Vào {dateTime.format(new Date(result.entryTime))}
                {result.exitTime ? ` · Ra ${dateTime.format(new Date(result.exitTime))}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {isActive && <Link href={`/staff/exit?plate=${encodeURIComponent(result.plateNumber)}`} data-testid={`staff-lookup-exit-${result.sessionId}`}
                className="inline-flex min-h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-semibold text-primary-foreground">
                Mở xe ra <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>}
              <Link href={sessionHref} onClick={(event) => {
                event.preventDefault();
                navigateToQuery(result.sessionId !== null ? String(result.sessionId) : result.ticketNumber ?? result.plateNumber);
              }} data-testid={`staff-lookup-history-${result.sessionId ?? result.ticketId}`}
                className="inline-flex min-h-9 items-center gap-2 rounded-md border border-border px-3 text-sm font-semibold text-foreground hover:bg-muted">
                <Ticket className="h-4 w-4" aria-hidden="true" />{result.sessionId !== null ? "Mở hồ sơ phiên" : "Mở hồ sơ vé"}
              </Link>
            </div>
          </li>;
        })}
      </ul>
    </section>}
  </div>;
}
