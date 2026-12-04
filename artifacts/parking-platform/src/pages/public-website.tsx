import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bike,
  Building2,
  CarFront,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Compass,
  Mail,
  MapPin,
  Menu,
  Navigation,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { getListPublicParkingLotsQueryKey, useListPublicParkingLots } from "@workspace/api-client-react";

const NAV_ITEMS = [
  { href: "/find-parking", label: "Tìm bãi xe" },
  { href: "/services", label: "Dịch vụ bãi xe" },
  { href: "/smart-parking", label: "Đỗ xe thông minh" },
  { href: "/partners", label: "Dành cho đối tác" },
  { href: "/news", label: "Tin tức & cập nhật" },
  { href: "/support", label: "Hỗ trợ" },
];

const PAGE_META: Record<string, { title: string; description: string; eyebrow: string; heading: string; intro: string }> = {
  "/services": {
    title: "Bãi đỗ thuận tiện cho mỗi hành trình",
    description: "Thông tin bãi đỗ rõ ràng, chỉ đường dễ dàng và hành trình đến nơi thuận tiện hơn.",
    eyebrow: "Dành cho mọi hành trình",
    heading: "Hành trình thuận tiện bắt đầu trước cổng bãi.",
    intro: "PARKOS kết nối địa điểm đỗ xe và hoạt động vận hành trong một trải nghiệm dễ sử dụng — giúp tài xế tìm được nơi đỗ, đội ngũ tại bãi phục vụ thông suốt hơn.",
  },
  "/smart-parking": {
    title: "Đỗ xe thông minh, thiết thực",
    description: "Kết nối việc tìm kiếm và vận hành bãi đỗ dựa trên các địa điểm thực tế.",
    eyebrow: "Công nghệ vì trải nghiệm tốt hơn",
    heading: "Bớt vòng quanh. Thêm an tâm.",
    intro: "Công nghệ đỗ xe hữu ích giúp mọi việc thường ngày đơn giản hơn: biết nên đi đâu, hiểu cách bãi hoạt động và giúp xe ra vào thuận tiện.",
  },
  "/partners": {
    title: "Vận hành bãi đỗ cùng PARKOS",
    description: "Trao đổi với PARKOS về việc đưa hoạt động bãi đỗ lên cùng một nền tảng.",
    eyebrow: "Dành cho chủ bãi và đơn vị vận hành",
    heading: "Bãi đỗ của bạn. Vận hành rõ ràng hơn.",
    intro: "PARKOS giúp đối tác kết nối địa điểm, hoạt động hằng ngày và thông tin dành cho tài xế. Hãy chia sẻ về bãi đỗ bạn đang quản lý để chúng ta cùng trao đổi hướng phù hợp.",
  },
  "/news": {
    title: "Góc PARKOS",
    description: "Chia sẻ thiết thực để trải nghiệm đỗ xe và vận hành bãi tốt hơn.",
    eyebrow: "Góc PARKOS",
    heading: "Trải nghiệm đỗ xe tốt bắt đầu từ những điều nhỏ.",
    intro: "Một vài gợi ý hữu ích dành cho tài xế, chủ bãi và những người giữ cho hoạt động tại bãi luôn thông suốt.",
  },
  "/support": {
    title: "Trợ giúp PARKOS",
    description: "Tìm thông tin về bãi đỗ hoặc liên hệ với đội ngũ PARKOS.",
    eyebrow: "PARKOS luôn sẵn sàng hỗ trợ",
    heading: "Cùng tìm hướng giải quyết phù hợp.",
    intro: "Nếu bạn cần hỏi về một bãi đỗ cụ thể, hãy bắt đầu từ thông tin được công bố tại địa điểm đó. Với câu hỏi về nền tảng hoặc hợp tác, đội ngũ PARKOS sẽ giúp bạn tìm bước tiếp theo.",
  },
};

const SITE_TYPE_LABELS: Record<string, string> = {
  residential: "Khu dân cư",
  shopping_mall: "Trung tâm thương mại",
  university: "Trường đại học",
  factory: "Nhà máy",
  hospital: "Bệnh viện",
  airport: "Sân bay",
  bus_terminal: "Bến xe",
  hotel: "Khách sạn",
  urban_parking: "Bãi đỗ trong đô thị",
  independent_parking_lot: "Bãi đỗ độc lập",
  other: "Khác",
};

function BrandMark() {
  return (
      <span className="flex items-center gap-2.5" aria-label="Trang chủ PARKOS">
      <span className="relative grid h-9 w-9 place-items-center rounded-xl bg-[#174a46] text-[#f4f0e4]">
        <span className="absolute left-[8px] top-[8px] h-[4px] w-[22px] rounded-full bg-[#d9a84e]" />
        <span className="absolute left-[8px] top-[15px] h-[4px] w-[16px] rounded-full bg-[#f4f0e4]" />
        <span className="absolute left-[8px] top-[22px] h-[4px] w-[22px] rounded-full bg-[#f4f0e4]" />
      </span>
      <span className="text-[19px] font-extrabold tracking-[-0.07em] text-[#173b39]">PARKOS</span>
    </span>
  );
}

function SiteHeader({ pathname }: { pathname: string }) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <header className="relative z-20 border-b border-[#d9d4c7] bg-[#f7f4eb]">
      <div className="mx-auto flex max-w-[1320px] items-center justify-between px-5 py-4 lg:px-10">
        <Link href="/" className="shrink-0" aria-label="Trang chủ PARKOS">
          <BrandMark />
        </Link>
        <nav className="hidden items-center gap-7 lg:flex" aria-label="Điều hướng chính">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={pathname === item.href ? "page" : undefined}
              className={`text-[13px] font-semibold transition-colors hover:text-[#ae7930] ${pathname === item.href ? "text-[#ae7930]" : "text-[#455957]"}`}
              data-testid={`link-nav-${item.href.slice(1)}`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="hidden items-center gap-4 lg:flex">
          <Link href="/login" className="text-[13px] font-bold text-[#36504d] transition-colors hover:text-[#ae7930]" data-testid="link-account-login">
            Tài khoản
          </Link>
          <Link href="/find-parking" className="inline-flex items-center gap-2 rounded-full bg-[#174a46] px-5 py-3 text-[13px] font-bold text-[#f8f5eb] transition-transform hover:-translate-y-0.5" data-testid="link-header-find-parking">
            Tìm bãi đỗ <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        <button
          type="button"
          className="grid h-10 w-10 place-items-center rounded-full border border-[#d9d4c7] text-[#173b39] lg:hidden"
          onClick={() => setMenuOpen((open) => !open)}
          aria-label={menuOpen ? "Đóng menu điều hướng" : "Mở menu điều hướng"}
          aria-expanded={menuOpen}
          data-testid="button-mobile-menu"
        >
          {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>
      {menuOpen && (
        <nav className="absolute left-0 right-0 top-full border-b border-[#d9d4c7] bg-[#f7f4eb] px-5 pb-5 shadow-lg lg:hidden" aria-label="Điều hướng trên điện thoại">
          <div className="mx-auto grid max-w-[1320px] gap-1">
            {NAV_ITEMS.map((item) => (
              <Link key={item.href} href={item.href} onClick={() => setMenuOpen(false)} className="rounded-xl px-3 py-3 text-sm font-semibold text-[#36504d] hover:bg-[#ece8dc]" data-testid={`link-mobile-${item.href.slice(1)}`}>
                {item.label}
              </Link>
            ))}
            <Link href="/login" onClick={() => setMenuOpen(false)} className="rounded-xl px-3 py-3 text-sm font-bold text-[#ae7930]" data-testid="link-mobile-account">Đăng nhập tài khoản</Link>
          </div>
        </nav>
      )}
    </header>
  );
}

function SiteFooter() {
  return (
    <footer className="bg-[#173b39] text-[#e9e7dc]">
      <div className="mx-auto grid max-w-[1320px] gap-12 px-5 py-14 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr] lg:px-10 lg:py-16">
        <div>
          <Link href="/" className="inline-flex"><span className="[&_span:last-child]:text-[#f5f1e7]"><BrandMark /></span></Link>
          <p className="mt-5 max-w-xs text-sm leading-6 text-[#bdc9c1]">Tìm bãi đỗ dễ dàng hơn, vận hành thông suốt hơn.</p>
          <p className="mt-8 font-mono text-[10px] uppercase tracking-[.17em] text-[#9cb0a8]">Đến nơi an tâm hơn.</p>
        </div>
        <div>
          <p className="mb-4 text-[11px] font-bold uppercase tracking-[.18em] text-[#d8aa58]">Khám phá</p>
          <div className="grid gap-3">
            {NAV_ITEMS.slice(0, 4).map((item) => <Link key={item.href} href={item.href} className="w-fit text-sm text-[#d3dcd5] hover:text-white">{item.label}</Link>)}
          </div>
        </div>
        <div>
          <p className="mb-4 text-[11px] font-bold uppercase tracking-[.18em] text-[#d8aa58]">Thông tin thêm</p>
          <div className="grid gap-3">
            <Link href="/news" className="w-fit text-sm text-[#d3dcd5] hover:text-white">Góc PARKOS</Link>
            <Link href="/support" className="w-fit text-sm text-[#d3dcd5] hover:text-white">Trợ giúp</Link>
            <Link href="/login" className="w-fit text-sm text-[#d3dcd5] hover:text-white">Đăng nhập tài khoản</Link>
          </div>
        </div>
        <div>
          <p className="mb-4 text-[11px] font-bold uppercase tracking-[.18em] text-[#d8aa58]">Liên hệ với chúng tôi</p>
          <a href="mailto:qplalawo@gmail.com" className="inline-flex items-center gap-2 text-sm text-[#d3dcd5] hover:text-white" data-testid="link-footer-email"><Mail className="h-4 w-4" /> qplalawo@gmail.com</a>
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-[1320px] flex-col gap-2 px-5 py-5 text-[11px] text-[#aabbb2] sm:flex-row sm:items-center sm:justify-between lg:px-10">
          <span>© PARKOS. Tìm bãi đỗ và di chuyển thuận tiện hơn.</span>
          <span>Thông tin bãi đỗ được công bố, không phản ánh chỗ trống theo thời gian thực.</span>
        </div>
      </div>
    </footer>
  );
}

function SearchBar({ initialValue = "", onSearch }: { initialValue?: string; onSearch: (value: string) => void }) {
  const [value, setValue] = useState(initialValue);
  return (
    <form
      className="flex flex-col gap-2 rounded-[20px] border border-[#d8d2c3] bg-[#fbf9f2] p-2 shadow-[0_12px_32px_rgba(28,60,53,.08)] sm:flex-row"
      onSubmit={(event) => { event.preventDefault(); onSearch(value.trim()); }}
      role="search"
    >
      <label className="flex min-w-0 flex-1 items-center gap-3 px-3">
        <MapPin className="h-5 w-5 shrink-0 text-[#a67631]" />
        <span className="sr-only">Tìm theo thành phố, địa chỉ hoặc tên bãi đỗ</span>
        <input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className="h-12 min-w-0 flex-1 bg-transparent text-sm text-[#173b39] outline-none placeholder:text-[#8a938a]"
          placeholder="Thành phố, địa chỉ hoặc tên bãi đỗ"
          data-testid="input-parking-search"
        />
      </label>
      <button type="submit" className="inline-flex h-12 items-center justify-center gap-2 rounded-[14px] bg-[#174a46] px-6 text-sm font-bold text-[#f7f4eb] transition-colors hover:bg-[#205b54]" data-testid="button-search-parking">
        <Search className="h-4 w-4" /> Tìm bãi đỗ
      </button>
    </form>
  );
}

function LocationDirectory({ lots, isLoading, isError, onRetry, initialQuery = "" }: {
  lots: ReturnType<typeof useListPublicParkingLots>["data"];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  initialQuery?: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [siteType, setSiteType] = useState("all");
  const [visibleCount, setVisibleCount] = useState(12);
  const safeLots = Array.isArray(lots) ? lots : [];
  const types = useMemo(() => [...new Set(safeLots.map((lot) => lot.siteType).filter(Boolean))].sort(), [safeLots]);
  const filteredLots = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return safeLots.filter((lot) => {
      const matchesQuery = !needle || [lot.name, lot.address, lot.city, lot.siteType].some((part) => String(part ?? "").toLocaleLowerCase().includes(needle));
      return matchesQuery && (siteType === "all" || lot.siteType === siteType);
    });
  }, [safeLots, query, siteType]);
  const visibleLots = filteredLots.slice(0, visibleCount);

  return (
    <section id="directory" className="scroll-mt-8">
      <div className="mb-7 flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="mb-3 font-mono text-[10px] font-bold uppercase tracking-[.2em] text-[#a67631]">Danh sách bãi đỗ PARKOS</p>
          <h2 className="font-serif text-3xl font-bold tracking-[-.045em] text-[#173b39] sm:text-4xl">Tìm nơi đỗ xe phù hợp.</h2>
          <p className="mt-2 max-w-xl text-sm leading-6 text-[#65736d]">Tìm các bãi PARKOS đang hoạt động theo tên, thành phố hoặc địa chỉ. Thông tin bãi không cho biết số chỗ còn trống theo thời gian thực.</p>
        </div>
        <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#65736d]"><ShieldCheck className="h-4 w-4 text-[#368071]" /> Chỉ hiển thị thông tin bãi được công bố</div>
      </div>
      <div className="mb-6 grid gap-3 sm:grid-cols-[1fr_auto]">
        <label className="flex items-center gap-3 rounded-2xl border border-[#d8d2c3] bg-[#fbf9f2] px-4">
          <Search className="h-4 w-4 shrink-0 text-[#a67631]" />
          <span className="sr-only">Lọc bãi đỗ xe</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Tìm theo thành phố, địa chỉ hoặc tên bãi" className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-[#8a938a]" data-testid="input-directory-search" />
          {query && <button type="button" onClick={() => setQuery("")} aria-label="Xóa nội dung tìm kiếm" className="rounded-full p-1 text-[#65736d] hover:bg-[#ece8dc]" data-testid="button-clear-search"><X className="h-4 w-4" /></button>}
        </label>
        <label className="flex items-center gap-2 rounded-2xl border border-[#d8d2c3] bg-[#fbf9f2] px-4">
          <SlidersHorizontal className="h-4 w-4 text-[#a67631]" />
          <span className="sr-only">Lọc theo loại bãi</span>
          <select value={siteType} onChange={(event) => setSiteType(event.target.value)} className="h-12 min-w-[150px] appearance-none bg-transparent pr-2 text-sm font-semibold text-[#36504d] outline-none" data-testid="select-site-type">
            <option value="all">Tất cả loại bãi</option>
            {types.map((type) => <option key={type} value={type}>{SITE_TYPE_LABELS[type] ?? type}</option>)}
          </select>
          <ChevronDown className="h-4 w-4 text-[#65736d]" />
        </label>
      </div>
      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2" role="status" aria-label="Đang tải danh sách bãi đỗ" data-testid="status-locations-loading">
          {[0, 1, 2, 3].map((item) => <div key={item} className="h-52 animate-pulse rounded-[22px] border border-[#e0dccf] bg-[#efede4]" />)}
        </div>
      ) : isError ? (
        <div className="rounded-[24px] border border-[#d8d2c3] bg-[#fbf9f2] px-6 py-12 text-center" role="alert" data-testid="status-locations-error">
          <CircleHelp className="mx-auto h-8 w-8 text-[#a67631]" />
          <h3 className="mt-4 text-lg font-bold text-[#173b39]">Chưa thể tải danh sách bãi đỗ.</h3>
          <p className="mt-2 text-sm text-[#65736d]">Vui lòng thử lại sau ít phút. Chúng tôi chỉ hiển thị địa điểm khi xác nhận được thông tin công bố.</p>
          <button type="button" onClick={onRetry} className="mt-5 rounded-full bg-[#174a46] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#205b54]" data-testid="button-retry-locations">Thử lại</button>
        </div>
      ) : safeLots.length === 0 ? (
        <div className="rounded-[24px] border border-dashed border-[#c8c4b7] bg-[#f1efe7] px-6 py-12 text-center" data-testid="status-locations-empty">
          <MapPin className="mx-auto h-8 w-8 text-[#a67631]" />
          <h3 className="mt-4 text-lg font-bold text-[#173b39]">Hiện chưa có bãi đỗ công khai nào.</h3>
          <p className="mt-2 text-sm text-[#65736d]">Vui lòng quay lại sau hoặc liên hệ với chúng tôi nếu bạn đang vận hành bãi đỗ.</p>
          <a href="mailto:qplalawo@gmail.com" className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#174a46] hover:text-[#a67631]">Trao đổi với PARKOS <ArrowUpRight className="h-4 w-4" /></a>
        </div>
      ) : filteredLots.length === 0 ? (
        <div className="rounded-[24px] border border-dashed border-[#c8c4b7] bg-[#f1efe7] px-6 py-12 text-center" data-testid="status-filter-empty">
          <Search className="mx-auto h-8 w-8 text-[#a67631]" />
          <h3 className="mt-4 text-lg font-bold text-[#173b39]">Không tìm thấy bãi đỗ phù hợp.</h3>
          <p className="mt-2 text-sm text-[#65736d]">Hãy thử tên bãi, thành phố, địa chỉ hoặc loại bãi khác.</p>
          <button type="button" onClick={() => { setQuery(""); setSiteType("all"); }} className="mt-5 text-sm font-bold text-[#174a46] underline underline-offset-4" data-testid="button-reset-filters">Xóa bộ lọc</button>
        </div>
      ) : (
        <>
          <p className="mb-3 text-xs text-[#65736d]" aria-live="polite" data-testid="text-location-count">Đang hiển thị {visibleLots.length} / {filteredLots.length} bãi đỗ phù hợp</p>
          <div className="grid gap-4 md:grid-cols-2">
            {visibleLots.map((lot) => (
              <article key={lot.id} className="group flex flex-col justify-between rounded-[22px] border border-[#d8d2c3] bg-[#fbf9f2] p-5 transition-transform duration-200 hover:-translate-y-1 hover:shadow-[0_12px_28px_rgba(28,60,53,.08)] sm:p-6" data-testid={`card-parking-lot-${lot.id}`}>
                <div>
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <span className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-[#e8eee5] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[.12em] text-[#397366]"><span className="h-1.5 w-1.5 rounded-full bg-[#4d937f]" /> Bãi đang hoạt động</span>
                      <h3 className="text-xl font-bold tracking-[-.03em] text-[#173b39]" data-testid={`text-lot-name-${lot.id}`}>{lot.name}</h3>
                    </div>
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[#efeadb] text-[#a67631]"><MapPin className="h-5 w-5" /></span>
                  </div>
                  <p className="mt-2 flex items-start gap-2 text-sm leading-5 text-[#65736d]"><Navigation className="mt-0.5 h-4 w-4 shrink-0" />{[lot.address, lot.city].filter(Boolean).join(", ") || "Chưa có địa chỉ"}</p>
                  <div className="mt-5 flex flex-wrap gap-x-5 gap-y-3 border-t border-[#e6e1d5] pt-4 text-xs text-[#536660]">
                    <span className="inline-flex items-center gap-1.5"><Clock3 className="h-4 w-4 text-[#a67631]" />{lot.openingHour || "Chưa có giờ hoạt động"}{lot.closingHour ? ` – ${lot.closingHour}` : ""}</span>
                    {lot.siteType && <span className="rounded-full border border-[#d8d2c3] px-2.5 py-1">{SITE_TYPE_LABELS[lot.siteType] ?? lot.siteType}</span>}
                  </div>
                  <div className="mt-4 rounded-xl bg-[#f1efe7] px-3.5 py-3">
                    <p className="mb-2 text-[10px] font-bold uppercase tracking-[.12em] text-[#758079]">Sức chứa công bố · không phải số chỗ trống hiện tại</p>
                    <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs font-semibold text-[#36504d]">
                      {typeof lot.carCapacity === "number" && <span className="inline-flex items-center gap-1.5"><CarFront className="h-4 w-4 text-[#a67631]" />{lot.carCapacity} chỗ ô tô</span>}
                      {typeof lot.motorbikeCapacity === "number" && <span className="inline-flex items-center gap-1.5"><Bike className="h-4 w-4 text-[#a67631]" />{lot.motorbikeCapacity} chỗ xe máy</span>}
                      {typeof lot.carCapacity !== "number" && typeof lot.motorbikeCapacity !== "number" && typeof lot.capacity === "number" && <span>{lot.capacity} chỗ đỗ tổng cộng</span>}
                    </div>
                  </div>
                </div>
                {lot.googleMapsUrl ? (
                  <a href={lot.googleMapsUrl} target="_blank" rel="noopener noreferrer" className="mt-5 inline-flex items-center justify-between rounded-xl border border-[#b9c9bd] px-4 py-3 text-sm font-bold text-[#174a46] transition-colors hover:bg-[#e9efe7]" data-testid={`link-directions-${lot.id}`}>
                    Mở chỉ đường <ArrowUpRight className="h-4 w-4" />
                  </a>
                ) : (
                  <p className="mt-5 text-xs text-[#758079]">Bãi đỗ này chưa có liên kết chỉ đường.</p>
                )}
              </article>
            ))}
          </div>
          {visibleLots.length < filteredLots.length && (
            <button type="button" onClick={() => setVisibleCount((count) => count + 12)} className="mt-7 rounded-full border border-[#b9c9bd] px-5 py-3 text-sm font-bold text-[#174a46] hover:bg-[#e9efe7]" data-testid="button-load-more-locations">
              Xem thêm bãi đỗ
            </button>
          )}
        </>
      )}
    </section>
  );
}

function HomePage({ lots, isLoading, isError, retry }: { lots: ReturnType<typeof useListPublicParkingLots>["data"]; isLoading: boolean; isError: boolean; retry: () => void }) {
  const [, setLocation] = useLocation();
  const [homeQuery, setHomeQuery] = useState("");
  const onSearch = (value: string) => setLocation(`/find-parking${value ? `?q=${encodeURIComponent(value)}` : ""}`);
  const safeLots = Array.isArray(lots) ? lots : [];
  return (
    <>
      <section className="relative overflow-hidden bg-[#e9e7d9]">
        <div className="mx-auto grid max-w-[1320px] items-center gap-10 px-5 pb-16 pt-12 md:grid-cols-[1.05fr_.95fr] md:pb-20 md:pt-20 lg:px-10 lg:pt-24">
          <div className="relative z-10">
            <p className="mb-5 inline-flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[.2em] text-[#a67631]"><span className="h-px w-7 bg-[#a67631]" /> Đến nơi thuận tiện hơn</p>
            <h1 className="max-w-[680px] font-serif text-[clamp(3.2rem,7vw,6.6rem)] font-bold leading-[.94] tracking-[-.07em] text-[#173b39]">Tìm nơi<br /><span className="text-[#a67631]">đỗ xe dễ dàng.</span></h1>
            <p className="mt-6 max-w-lg text-base leading-7 text-[#536660] sm:text-lg sm:leading-8">Tìm bãi đỗ PARKOS thực tế, xem thông tin và mở chỉ đường. Chủ động hơn một chút trước khi bạn lên đường.</p>
            <div className="mt-8 max-w-xl">
              <SearchBar initialValue={homeQuery} onSearch={(value) => { setHomeQuery(value); onSearch(value); }} />
              <p className="mt-3 text-[11px] text-[#758079]">Chỉ hiển thị bãi công khai đang hoạt động. Không có thông tin chỗ trống theo thời gian thực.</p>
            </div>
            <div className="mt-10 flex items-center gap-3 text-xs font-semibold text-[#536660]">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-[#d8e3d8] text-[#397366]"><Check className="h-4 w-4" /></span>
              <span>{isLoading ? "Đang kiểm tra danh sách địa điểm…" : isError ? "Danh sách bãi đỗ tạm thời chưa khả dụng" : `Hiện có ${safeLots.length} địa điểm công khai`}</span>
            </div>
          </div>
          <div className="relative min-h-[350px] overflow-hidden rounded-[34px] bg-[#174a46] p-5 text-[#f7f4eb] sm:min-h-[440px] sm:p-8">
            <div className="absolute inset-0 opacity-70" aria-hidden="true">
              <svg viewBox="0 0 600 500" className="h-full w-full" fill="none">
                <path d="M-80 435C67 390 88 340 176 312c115-36 103 29 210-14 84-34 104-117 221-138" stroke="#8eb2a1" strokeWidth="2" strokeDasharray="8 12" />
                <path d="M-34 166c85 41 128 78 221 60 104-20 105-112 184-91 76 19 65 123 224 141" stroke="#6c9a8a" strokeWidth="1.5" />
                <path d="M90 -25c40 95 66 162 33 250-31 82 30 139 103 178 69 36 95 73 89 136" stroke="#6c9a8a" strokeWidth="1.5" />
                <path d="M378-15c-9 96-1 152 45 207 55 66 25 110-27 168-51 57-20 108 11 165" stroke="#6c9a8a" strokeWidth="1.5" />
                <path d="M-14 251c110 2 151-38 217-27 104 17 93 85 176 82 87-3 108-88 228-83" stroke="#6c9a8a" strokeWidth="1.5" />
                <circle cx="396" cy="164" r="76" fill="#d8aa58" fillOpacity=".10" />
                <circle cx="396" cy="164" r="47" fill="#d8aa58" fillOpacity=".13" />
              </svg>
            </div>
            <div className="relative flex h-full min-h-[310px] flex-col justify-between sm:min-h-[376px]">
              <div className="flex items-start justify-between">
                <span className="font-mono text-[10px] uppercase tracking-[.18em] text-[#b8c9bd]">Biết nơi đến, bớt phải tìm đường</span>
                <span className="grid h-11 w-11 place-items-center rounded-full border border-white/20"><Compass className="h-5 w-5 text-[#d8aa58]" /></span>
              </div>
              <div className="relative mx-auto mt-12 w-full max-w-[355px]">
                <div className="absolute -right-2 top-1/2 h-40 w-40 -translate-y-1/2 rounded-full bg-[#d8aa58]/10 blur-2xl" />
                <div className="relative rounded-[26px] border border-white/15 bg-[#f4f0e4] p-5 text-[#173b39] shadow-[0_22px_50px_rgba(10,34,31,.25)] sm:p-6">
                  <div className="flex items-center justify-between border-b border-[#e1ddcf] pb-4">
                    <span className="text-xs font-bold uppercase tracking-[.12em]">Điểm đến tiếp theo</span>
                    <span className="rounded-full bg-[#e4eee5] px-2.5 py-1 text-[10px] font-bold text-[#397366]">Danh sách PARKOS</span>
                  </div>
                  <div className="mt-5 flex gap-3">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[#e8eadc] text-[#a67631]"><MapPin className="h-5 w-5" /></span>
                    <div><p className="text-sm font-bold">Địa điểm thực. Thông tin rõ ràng.</p><p className="mt-1 text-xs leading-5 text-[#68766e]">Tìm theo thành phố hoặc tên bãi, rồi mở chỉ đường.</p></div>
                  </div>
                  <div className="mt-5 flex items-center justify-between rounded-xl bg-[#e9e7d9] px-3.5 py-3 text-xs font-semibold text-[#536660]"><span>Thông tin bãi được công bố</span><ShieldCheck className="h-4 w-4 text-[#397366]" /></div>
                </div>
                <div className="absolute -bottom-6 -left-5 flex h-14 w-14 items-center justify-center rounded-full border-[5px] border-[#174a46] bg-[#d8aa58] text-[#173b39] shadow-lg"><Navigation className="h-5 w-5" /></div>
              </div>
              <div className="mt-12 flex items-end justify-between">
                <p className="max-w-[220px] text-xs leading-5 text-[#b8c9bd]">Chọn đúng bãi đỗ giúp phần còn lại của ngày trở nên nhẹ nhàng hơn.</p>
                <span className="font-mono text-[10px] text-[#b8c9bd]">01 / ĐẾN NƠI</span>
              </div>
            </div>
          </div>
        </div>
      </section>
      <section className="bg-[#f7f4eb] py-16 sm:py-20">
        <div className="mx-auto max-w-[1320px] px-5 lg:px-10">
          <LocationDirectory lots={lots} isLoading={isLoading} isError={isError} onRetry={retry} />
        </div>
      </section>
      <section className="overflow-hidden bg-[#d8e2d8]">
        <div className="mx-auto grid max-w-[1320px] gap-8 px-5 py-16 md:grid-cols-[1.1fr_.9fr] md:items-center md:py-20 lg:px-10">
          <div>
            <p className="mb-3 font-mono text-[10px] font-bold uppercase tracking-[.2em] text-[#a67631]">Dành cho đối tác bãi đỗ</p>
            <h2 className="max-w-2xl font-serif text-4xl font-bold leading-[1.02] tracking-[-.055em] text-[#173b39] sm:text-5xl">Giúp khách dễ tìm bãi, đội ngũ dễ vận hành.</h2>
            <p className="mt-5 max-w-xl text-sm leading-7 text-[#536660]">Kết nối địa điểm đỗ xe và hoạt động vận hành trong trải nghiệm thuận tiện hơn cho đội ngũ và tài xế.</p>
          </div>
          <div className="flex flex-col items-start gap-5 rounded-[24px] border border-[#bfd0c1] bg-[#eef1e8] p-6 sm:p-8">
            <Building2 className="h-7 w-7 text-[#a67631]" />
            <p className="text-sm leading-6 text-[#536660]">Bạn sở hữu hoặc quản lý bãi đỗ? Hãy cùng trao đổi về hướng hợp tác phù hợp.</p>
            <Link href="/partners" className="inline-flex items-center gap-2 rounded-full bg-[#174a46] px-5 py-3 text-sm font-bold text-white hover:bg-[#205b54]" data-testid="link-home-partner">Tìm hiểu hợp tác <ArrowRight className="h-4 w-4" /></Link>
          </div>
        </div>
      </section>
      <section className="bg-[#f7f4eb]">
        <div className="mx-auto flex max-w-[1320px] flex-col gap-5 px-5 py-12 sm:flex-row sm:items-center sm:justify-between lg:px-10">
          <p className="max-w-xl text-sm leading-6 text-[#65736d]">Bạn cần tìm bãi đỗ hoặc muốn hiểu thêm thông tin? PARKOS sẵn lòng hỗ trợ.</p>
          <Link href="/support" className="inline-flex items-center gap-2 text-sm font-bold text-[#174a46] hover:text-[#a67631]">Xem mục trợ giúp <ArrowRight className="h-4 w-4" /></Link>
        </div>
      </section>
    </>
  );
}

function FindParkingPage({ lots, isLoading, isError, retry, location }: { lots: ReturnType<typeof useListPublicParkingLots>["data"]; isLoading: boolean; isError: boolean; retry: () => void; location: string }) {
  const initialQuery = new URLSearchParams(location.split("?")[1] ?? "").get("q") ?? "";
  const [, setLocation] = useLocation();
  return (
    <main className="min-h-[65vh] bg-[#f7f4eb]">
      <section className="bg-[#e9e7d9]">
        <div className="mx-auto max-w-[1320px] px-5 pb-10 pt-12 lg:px-10 lg:pb-14">
          <div className="max-w-3xl">
            <p className="mb-4 font-mono text-[10px] font-bold uppercase tracking-[.2em] text-[#a67631]">Danh sách bãi đỗ PARKOS</p>
            <h1 className="font-serif text-5xl font-bold tracking-[-.065em] text-[#173b39] sm:text-6xl">Tìm bãi đỗ gần bạn.</h1>
            <p className="mt-4 max-w-2xl text-sm leading-7 text-[#536660]">Tìm các bãi PARKOS đang hoạt động theo thông tin địa điểm được công bố. Tìm theo thành phố, đường phố hoặc tên bãi, rồi mở chỉ đường để lên kế hoạch di chuyển.</p>
          </div>
          <div className="mt-7 max-w-2xl">
            <SearchBar key={initialQuery} initialValue={initialQuery} onSearch={(value) => setLocation(`/find-parking${value ? `?q=${encodeURIComponent(value)}` : ""}`)} />
          </div>
        </div>
      </section>
      <div className="mx-auto max-w-[1320px] px-5 py-12 lg:px-10 lg:py-16">
        <LocationDirectory lots={lots} isLoading={isLoading} isError={isError} onRetry={retry} initialQuery={initialQuery} />
      </div>
    </main>
  );
}

function InfoPage({ pathname }: { pathname: string }) {
  const page = PAGE_META[pathname] ?? PAGE_META["/services"];
  const isPartner = pathname === "/partners";
  const isSupport = pathname === "/support";
  const isJournal = pathname === "/news";
  const isSmart = pathname === "/smart-parking";
  return (
    <main className="min-h-[65vh] bg-[#f7f4eb]">
      <section className="relative overflow-hidden bg-[#e9e7d9]">
        <div className="absolute -right-16 -top-24 h-[360px] w-[360px] rounded-full border border-[#c9c5b5] sm:right-[8%]" aria-hidden="true" />
        <div className="absolute -right-4 -top-12 h-[240px] w-[240px] rounded-full border border-[#c9c5b5]" aria-hidden="true" />
        <div className="relative mx-auto max-w-[1320px] px-5 pb-16 pt-14 sm:pb-20 sm:pt-20 lg:px-10">
          <div className="max-w-4xl">
            <p className="mb-5 font-mono text-[10px] font-bold uppercase tracking-[.2em] text-[#a67631]">{page.eyebrow}</p>
            <h1 className="font-serif text-[clamp(3rem,7vw,6.2rem)] font-bold leading-[.96] tracking-[-.07em] text-[#173b39]">{page.heading}</h1>
            <p className="mt-6 max-w-2xl text-base leading-7 text-[#536660] sm:text-lg sm:leading-8">{page.intro}</p>
            {isPartner ? (
              <a href="mailto:qplalawo@gmail.com?subject=PARKOS%20partnership%20enquiry" className="mt-8 inline-flex items-center gap-2 rounded-full bg-[#174a46] px-6 py-3.5 text-sm font-bold text-white hover:bg-[#205b54]" data-testid="link-partner-inquiry">Bắt đầu trao đổi <ArrowRight className="h-4 w-4" /></a>
            ) : isSupport ? (
              <a href="mailto:qplalawo@gmail.com?subject=PARKOS%20support%20enquiry" className="mt-8 inline-flex items-center gap-2 rounded-full bg-[#174a46] px-6 py-3.5 text-sm font-bold text-white hover:bg-[#205b54]" data-testid="link-support-email">Gửi email cho PARKOS <Mail className="h-4 w-4" /></a>
            ) : isJournal ? (
              <Link href="/find-parking" className="mt-8 inline-flex items-center gap-2 rounded-full bg-[#174a46] px-6 py-3.5 text-sm font-bold text-white hover:bg-[#205b54]" data-testid="link-journal-find-sites">Tìm bãi đỗ <ArrowRight className="h-4 w-4" /></Link>
            ) : (
              <Link href="/find-parking" className="mt-8 inline-flex items-center gap-2 rounded-full bg-[#174a46] px-6 py-3.5 text-sm font-bold text-white hover:bg-[#205b54]" data-testid="link-page-find-parking">Khám phá bãi đỗ <ArrowRight className="h-4 w-4" /></Link>
            )}
          </div>
        </div>
      </section>

      {isPartner && <PartnerContent />}
      {isSupport && <SupportContent />}
      {isJournal && <JournalContent />}
      {isSmart && <SmartContent />}
      {pathname === "/services" && <ServicesContent />}
    </main>
  );
}

function ServicesContent() {
  const services = [
    { number: "01", icon: MapPin, title: "Tìm địa điểm thực tế", text: "Khám phá các bãi PARKOS công khai đang hoạt động cùng địa chỉ, loại bãi và giờ mở cửa được công bố." },
    { number: "02", icon: Navigation, title: "Dễ dàng tìm đường", text: "Mở liên kết chỉ đường của bãi nếu có và lên lộ trình trước khi khởi hành." },
    { number: "03", icon: Building2, title: "Vận hành rõ ràng hơn", text: "PARKOS kết nối thông tin địa điểm và hoạt động bãi đỗ trên cùng một nền tảng dành cho đối tác." },
  ];
  return (
    <section className="mx-auto max-w-[1320px] px-5 py-14 sm:py-20 lg:px-10">
      <div className="grid gap-8 md:grid-cols-[.8fr_1.2fr]">
        <div>
          <p className="font-mono text-[10px] font-bold uppercase tracking-[.2em] text-[#a67631]">Dịch vụ thiết thực</p>
          <h2 className="mt-4 font-serif text-4xl font-bold leading-tight tracking-[-.05em] text-[#173b39]">Thông tin hữu ích, vừa đủ và rõ ràng.</h2>
        </div>
        <div className="divide-y divide-[#ded9cc] border-y border-[#ded9cc]">
          {services.map((item) => {
            const Icon = item.icon;
            return <article key={item.number} className="grid gap-4 py-6 sm:grid-cols-[52px_1fr] sm:py-7">
              <span className="font-mono text-xs text-[#a67631]">{item.number}</span>
              <div className="flex gap-4">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[#e8eadc] text-[#397366]"><Icon className="h-5 w-5" /></span>
                <div><h3 className="text-lg font-bold text-[#173b39]">{item.title}</h3><p className="mt-2 max-w-xl text-sm leading-6 text-[#65736d]">{item.text}</p></div>
              </div>
            </article>;
          })}
        </div>
      </div>
      <div className="mt-14 flex flex-col gap-5 rounded-[26px] bg-[#173b39] p-7 text-[#f4f0e4] sm:flex-row sm:items-center sm:justify-between sm:p-10">
        <div><p className="font-mono text-[10px] uppercase tracking-[.18em] text-[#d8aa58]">Thông tin trước chuyến đi</p><p className="mt-2 text-xl font-semibold">Sức chứa công bố không đồng nghĩa với số chỗ còn trống.</p></div>
        <Link href="/find-parking" className="inline-flex shrink-0 items-center gap-2 rounded-full bg-[#d8aa58] px-5 py-3 text-sm font-bold text-[#173b39] hover:bg-[#e6bc72]">Xem danh sách bãi <ArrowRight className="h-4 w-4" /></Link>
      </div>
    </section>
  );
}

function PartnerContent() {
  return (
    <section className="mx-auto max-w-[1320px] px-5 py-14 sm:py-20 lg:px-10">
      <div className="grid gap-12 lg:grid-cols-[.9fr_1.1fr]">
        <div>
          <p className="font-mono text-[10px] font-bold uppercase tracking-[.2em] text-[#a67631]">Hợp tác bắt đầu từ việc lắng nghe</p>
          <h2 className="mt-4 font-serif text-4xl font-bold leading-tight tracking-[-.055em] text-[#173b39]">Phù hợp với cách bãi đỗ của bạn đang vận hành.</h2>
          <p className="mt-5 text-sm leading-7 text-[#65736d]">Mỗi địa điểm có đặc thù riêng. PARKOS hỗ trợ kết nối thông tin bãi, công việc hằng ngày và những điều tài xế cần biết để đến nơi thuận tiện.</p>
          <a href="mailto:qplalawo@gmail.com?subject=PARKOS%20partnership%20enquiry" className="mt-7 inline-flex items-center gap-2 text-sm font-bold text-[#174a46] hover:text-[#a67631]" data-testid="link-partners-contact">qplalawo@gmail.com <ArrowUpRight className="h-4 w-4" /></a>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            ["Kết nối trên một nền tảng", "Quản lý địa điểm và quy trình vận hành rõ ràng hơn."],
            ["Thông tin hữu ích cho tài xế", "Giúp tài xế dễ tìm thấy thông tin công khai cần thiết về bãi."],
            ["Sẵn sàng mở rộng", "Trao đổi về cách PARKOS có thể hỗ trợ một bãi hoặc cả hệ thống."],
            ["Bắt đầu bằng trao đổi thực tế", "Chúng tôi sẽ tìm hiểu hoạt động của bạn trước khi đề xuất bước tiếp theo."],
          ].map(([title, text], index) => <article key={title} className={`rounded-[22px] border border-[#d8d2c3] p-6 ${index === 0 ? "bg-[#e5ece3]" : "bg-[#fbf9f2]"}`}>
            <span className="font-mono text-[10px] text-[#a67631]">0{index + 1}</span>
            <h3 className="mt-5 text-lg font-bold text-[#173b39]">{title}</h3>
            <p className="mt-2 text-sm leading-6 text-[#65736d]">{text}</p>
          </article>)}
        </div>
      </div>
      <div className="mt-12 rounded-[26px] border border-[#d8d2c3] bg-[#fbf9f2] p-6 sm:flex sm:items-center sm:justify-between sm:p-8">
        <div><h3 className="text-xl font-bold text-[#173b39]">Chia sẻ với chúng tôi về bãi đỗ của bạn.</h3><p className="mt-2 text-sm text-[#65736d]">Bạn chỉ cần gửi một email ngắn để bắt đầu trao đổi.</p></div>
        <a href="mailto:qplalawo@gmail.com?subject=PARKOS%20partnership%20enquiry" className="mt-5 inline-flex items-center gap-2 rounded-full bg-[#174a46] px-5 py-3 text-sm font-bold text-white hover:bg-[#205b54] sm:mt-0" data-testid="link-partner-send-email">Gửi email cho PARKOS <Mail className="h-4 w-4" /></a>
      </div>
    </section>
  );
}

function SmartContent() {
  const principles = [
    ["Ưu tiên tính hữu ích", "Công nghệ nên giải quyết những bất tiện thực tế mà mọi người gặp khi đỗ xe."],
    ["Phù hợp với đặc thù từng bãi", "Mỗi địa điểm có mặt bằng, giờ hoạt động và cách vận hành riêng."],
    ["Thông tin minh bạch", "Thông tin bãi được công bố rất hữu ích, nhưng không thể hiện số chỗ còn trống theo thời gian thực."],
  ];
  return (
    <section className="mx-auto max-w-[1320px] px-5 py-14 sm:py-20 lg:px-10">
      <div className="grid gap-12 lg:grid-cols-[.8fr_1.2fr]">
        <div><p className="font-mono text-[10px] font-bold uppercase tracking-[.2em] text-[#a67631]">Công nghệ đúng lúc, đúng việc</p><h2 className="mt-4 font-serif text-4xl font-bold tracking-[-.055em] text-[#173b39]">Công nghệ phục vụ nhu cầu thực tế.</h2><p className="mt-5 text-sm leading-7 text-[#65736d]">Đỗ xe thông minh không có nghĩa là thêm phức tạp. Đó là kết nối thông tin hữu ích với hoạt động vận hành đáng tin cậy, để trải nghiệm tốt hơn cho mọi người.</p></div>
        <div className="space-y-3">{principles.map(([title, text], i) => <article key={title} className="flex gap-5 rounded-[22px] border border-[#d8d2c3] bg-[#fbf9f2] p-5 sm:p-6"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#174a46] font-mono text-xs text-[#f4f0e4]">0{i + 1}</span><div><h3 className="text-lg font-bold text-[#173b39]">{title}</h3><p className="mt-2 text-sm leading-6 text-[#65736d]">{text}</p></div></article>)}</div>
      </div>
      <div className="mt-12 grid overflow-hidden rounded-[26px] bg-[#d8e2d8] md:grid-cols-3">
        <div className="p-6 sm:p-8"><MapPin className="h-6 w-6 text-[#a67631]" /><p className="mt-5 text-sm font-bold text-[#173b39]">Chọn đúng bãi đỗ</p><p className="mt-2 text-xs leading-5 text-[#65736d]">Tìm các địa điểm công khai đã xác thực.</p></div>
        <div className="border-y border-[#bfd0c1] p-6 sm:border-x sm:border-y-0 sm:p-8"><Clock3 className="h-6 w-6 text-[#a67631]" /><p className="mt-5 text-sm font-bold text-[#173b39]">Nắm thông tin cơ bản</p><p className="mt-2 text-xs leading-5 text-[#65736d]">Xem giờ hoạt động và thông tin được công bố.</p></div>
        <div className="p-6 sm:p-8"><Navigation className="h-6 w-6 text-[#a67631]" /><p className="mt-5 text-sm font-bold text-[#173b39]">Chủ động đến bãi</p><p className="mt-2 text-xs leading-5 text-[#65736d]">Mở chỉ đường nếu bãi có cung cấp.</p></div>
      </div>
    </section>
  );
}

function JournalContent() {
  const articles = [
    { label: "Dành cho tài xế", title: "Đến nơi nhẹ nhàng hơn nhờ vài thông tin hữu ích.", text: "Kiểm tra địa chỉ, giờ hoạt động được công bố và mở chỉ đường trước khi khởi hành. Lưu ý: sức chứa công bố không cho biết hiện còn bao nhiêu chỗ trống.", link: "/find-parking", cta: "Xem danh sách bãi" },
    { label: "Dành cho đơn vị vận hành", title: "Thông tin tài xế cần biết về bãi đỗ.", text: "Tên bãi rõ ràng, địa chỉ dễ tìm, giờ hoạt động và chỉ đường giúp tài xế chủ động hơn khi đến bãi.", link: "/partners", cta: "Trao đổi về bãi đỗ" },
    { label: "Cách PARKOS hoạt động", title: "Đỗ xe thông minh nghĩa là gì?", text: "Đỗ xe thông minh kết nối thông tin thiết thực với hoạt động tại bãi — mà không khiến những việc đơn giản trở nên phức tạp.", link: "/smart-parking", cta: "Tìm hiểu cách tiếp cận" },
  ];
  return (
    <section className="mx-auto max-w-[1320px] px-5 py-14 sm:py-20 lg:px-10">
      <div className="mb-8 flex items-end justify-between gap-4"><div><p className="font-mono text-[10px] font-bold uppercase tracking-[.2em] text-[#a67631]">Gợi ý trên mỗi hành trình</p><h2 className="mt-3 font-serif text-4xl font-bold tracking-[-.055em] text-[#173b39]">Những điều nhỏ tạo khác biệt.</h2></div><span className="hidden font-mono text-[10px] text-[#65736d] sm:block">PARKOS / GÓC CHIA SẺ</span></div>
      <div className="grid gap-4 lg:grid-cols-3">
        {articles.map((article, i) => <article key={article.title} className={`flex min-h-[330px] flex-col rounded-[24px] border border-[#d8d2c3] p-6 sm:p-7 ${i === 0 ? "bg-[#e5ece3]" : "bg-[#fbf9f2]"}`}>
          <div className="flex items-center justify-between"><span className="rounded-full border border-[#c8d2c5] px-3 py-1 text-[10px] font-bold uppercase tracking-[.12em] text-[#397366]">{article.label}</span><ArrowDownRight className="h-5 w-5 text-[#a67631]" /></div>
          <h3 className="mt-8 font-serif text-2xl font-bold leading-tight tracking-[-.04em] text-[#173b39]">{article.title}</h3>
          <p className="mt-4 text-sm leading-6 text-[#65736d]">{article.text}</p>
          <Link href={article.link} className="mt-auto inline-flex items-center gap-2 pt-7 text-sm font-bold text-[#174a46] hover:text-[#a67631]">{article.cta} <ArrowRight className="h-4 w-4" /></Link>
        </article>)}
      </div>
      <p className="mt-8 text-xs text-[#7d8980]">Góc PARKOS chia sẻ thông tin thiết thực, không cập nhật tình trạng hoạt động hay chỗ trống theo thời gian thực.</p>
    </section>
  );
}

function SupportContent() {
  const questions = [
    ["Làm thế nào để tìm bãi đỗ xe?", "Tìm theo tên bãi, thành phố hoặc địa chỉ trong danh sách. Nếu có liên kết chỉ đường, bạn có thể mở ngay từ thông tin bãi."],
    ["Sức chứa được liệt kê có nghĩa là hiện còn chỗ không?", "Không. Sức chứa là thông tin bãi được công bố, không phản ánh số chỗ trống theo thời gian thực. Vui lòng liên hệ trực tiếp với bãi nếu cần biết tình trạng hiện tại."],
    ["Tôi có thể hỏi về một địa điểm cụ thể ở đâu?", "Gửi email cho PARKOS kèm tên bãi và thành phố, chúng tôi sẽ hướng dẫn bạn đến đúng nơi cần liên hệ."],
    ["Tôi đang quản lý bãi đỗ. Làm sao để trao đổi?", "Gửi email đến qplalawo@gmail.com và chia sẻ một vài thông tin về hoạt động của bạn. PARKOS sẽ liên hệ để trao đổi thêm."],
  ];
  return (
    <section className="mx-auto grid max-w-[1320px] gap-12 px-5 py-14 sm:py-20 lg:grid-cols-[.7fr_1.3fr] lg:px-10">
      <div><p className="font-mono text-[10px] font-bold uppercase tracking-[.2em] text-[#a67631]">Câu hỏi thường gặp</p><h2 className="mt-4 font-serif text-4xl font-bold tracking-[-.055em] text-[#173b39]">Giải đáp rõ ràng, ngay tại đây.</h2><p className="mt-5 text-sm leading-7 text-[#65736d]">Bạn vẫn cần hỗ trợ? Gửi email đến <a href="mailto:qplalawo@gmail.com" className="font-bold text-[#174a46] hover:text-[#a67631]">qplalawo@gmail.com</a>.</p></div>
      <div className="divide-y divide-[#ded9cc] border-y border-[#ded9cc]">
        {questions.map(([question, answer]) => <details key={question} className="group py-5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-base font-bold text-[#173b39] marker:hidden" data-testid={`faq-${question.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}>
            {question}<ChevronDown className="h-4 w-4 shrink-0 text-[#a67631] transition-transform group-open:rotate-180" />
          </summary>
          <p className="max-w-2xl pt-3 text-sm leading-6 text-[#65736d]">{answer}</p>
        </details>)}
      </div>
    </section>
  );
}

export default function PublicWebsite() {
  const [location] = useLocation();
  const pathname = location.split("?")[0].replace(/\/$/, "") || "/";
  const needsDirectory = pathname === "/" || pathname === "/find-parking";
  const { data, isLoading, isError, refetch } = useListPublicParkingLots({
    query: { enabled: needsDirectory, queryKey: getListPublicParkingLotsQueryKey(), staleTime: 60_000 },
  });

  const meta = pathname === "/" ? {
    title: "PARKOS | Tìm nơi đỗ xe dễ dàng",
    description: "Tìm bãi đỗ PARKOS thực tế, xem thông tin được công bố và mở chỉ đường để chủ động cho hành trình.",
  } : pathname === "/find-parking" ? {
    title: "Tìm bãi đỗ | PARKOS",
    description: "Tìm bãi PARKOS đang hoạt động theo thành phố, địa chỉ hoặc tên bãi.",
  } : {
    title: `${PAGE_META[pathname]?.title ?? "PARKOS"} | PARKOS`,
    description: PAGE_META[pathname]?.description ?? "Nền tảng vận hành và danh sách địa điểm đỗ xe PARKOS.",
  };
  useEffect(() => {
    document.title = meta.title;
    const upsertMeta = (selector: string, attr: string, key: string, content: string) => {
      let element = document.head.querySelector<HTMLMetaElement>(selector);
      if (!element) {
        element = document.createElement("meta");
        element.setAttribute(attr, key);
        document.head.appendChild(element);
      }
      element.content = content;
    };
    upsertMeta('meta[name="description"]', "name", "description", meta.description);
    upsertMeta('meta[property="og:title"]', "property", "og:title", meta.title);
    upsertMeta('meta[property="og:description"]', "property", "og:description", meta.description);
    upsertMeta('meta[property="og:type"]', "property", "og:type", "website");
    upsertMeta('meta[name="twitter:card"]', "name", "twitter:card", "summary");
    upsertMeta('meta[name="twitter:title"]', "name", "twitter:title", meta.title);
    upsertMeta('meta[name="twitter:description"]', "name", "twitter:description", meta.description);
  }, [meta.title, meta.description]);

  return (
    <div className="min-h-[100dvh] bg-[#f7f4eb] text-[#173b39]">
      <SiteHeader pathname={pathname} />
      {pathname === "/" ? (
        <main>
          <HomePage lots={data} isLoading={isLoading} isError={isError} retry={() => { void refetch(); }} />
        </main>
      ) : pathname === "/find-parking" ? (
        <FindParkingPage lots={data} isLoading={isLoading} isError={isError} retry={() => { void refetch(); }} location={location} />
      ) : PAGE_META[pathname] ? (
        <InfoPage pathname={pathname} />
      ) : (
        <main className="grid min-h-[65vh] place-items-center bg-[#f7f4eb] px-5 py-16">
          <section className="max-w-xl rounded-[26px] border border-[#d8d2c3] bg-[#fbf9f2] p-8 text-center">
            <MapPin className="mx-auto h-9 w-9 text-[#a67631]" />
            <p className="mt-4 font-mono text-[10px] font-bold uppercase tracking-[.18em] text-[#a67631]">Không tìm thấy trang</p>
            <h1 className="mt-2 font-serif text-3xl font-bold text-[#173b39]">Trang này không có trên bản đồ.</h1>
            <p className="mt-3 text-sm leading-6 text-[#65736d]">Có thể trang đã được chuyển. Quay lại PARKOS để tìm điểm đến tiếp theo.</p>
            <Link href="/" className="mt-6 inline-flex items-center gap-2 rounded-full bg-[#174a46] px-5 py-3 text-sm font-bold text-white hover:bg-[#205b54]">Về trang chủ <ArrowRight className="h-4 w-4" /></Link>
          </section>
        </main>
      )}
      <SiteFooter />
    </div>
  );
}
