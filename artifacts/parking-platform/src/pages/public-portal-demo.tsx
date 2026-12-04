import { ArrowLeft, ArrowUpRight, ShieldCheck } from "lucide-react";
import { Link, useParams } from "wouter";
import { PUBLIC_PORTAL_DEMO_FIXTURES } from "@/data/public-portal-demo-fixtures";

export default function PublicPortalDemo() {
  const { portalSlug } = useParams<{ portalSlug?: string }>();
  const selected = PUBLIC_PORTAL_DEMO_FIXTURES.find((demo) => demo.slug === portalSlug);

  if (portalSlug && !selected) {
    return (
      <main className="min-h-screen bg-slate-50 px-5 py-12 text-slate-900">
        <section className="mx-auto max-w-3xl rounded-2xl border bg-white p-8">
          <p className="text-sm text-slate-600">Không tìm thấy bản demo này.</p>
          <Link href="/demo" className="mt-4 inline-flex items-center gap-2 font-semibold text-blue-700">
            <ArrowLeft className="h-4 w-4" /> Xem các bản demo
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-800 bg-slate-950 text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-5">
          <Link href="/demo" className="text-lg font-black tracking-tight">ParkOS <span className="text-blue-300">DEMO</span></Link>
          <Link href="/login" className="rounded-lg border border-white/20 px-3 py-2 text-sm font-semibold text-white/90 hover:bg-white/10">
            Đăng nhập
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-6 px-5 py-8 sm:py-10">
        <div role="status" data-testid="public-demo-read-only-banner" className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p><strong>DEMO · CHỈ ĐỌC.</strong> Dữ liệu minh họa tĩnh, không kết nối bãi thật và không thể thực hiện thao tác.</p>
        </div>

        <section className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-700">ParkOS · Bản xem trước công khai</p>
          <h1 className="text-3xl font-black tracking-tight">{selected ? `Demo ${selected.title}` : "Chọn portal để xem demo"}</h1>
          <p className="max-w-2xl text-sm leading-6 text-slate-600">
            {selected ? selected.description : "Xem giao diện minh họa theo từng vai trò. Mọi số liệu trên trang đều là dữ liệu mẫu."}
          </p>
        </section>

        <nav aria-label="Các portal demo" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PUBLIC_PORTAL_DEMO_FIXTURES.map((demo) => (
            <Link
              key={demo.slug}
              href={`/demo/${demo.slug}`}
              data-testid={`public-demo-link-${demo.slug}`}
              aria-current={selected?.slug === demo.slug ? "page" : undefined}
              className={`group rounded-xl border bg-white p-4 transition-colors hover:border-blue-400 hover:bg-blue-50/50 ${
                selected?.slug === demo.slug ? "border-blue-500 ring-1 ring-blue-500" : "border-slate-200"
              }`}
            >
              <span className="flex items-center justify-between gap-3">
                <span>
                  <strong className="block">{demo.title}</strong>
                  <span className="mt-1 block text-xs text-slate-500">{demo.role}</span>
                </span>
                <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-blue-700" aria-hidden="true" />
              </span>
            </Link>
          ))}
        </nav>

        {selected && (
          <section className="space-y-5" aria-label={`Dữ liệu demo ${selected.title}`}>
            <div className="grid gap-3 sm:grid-cols-3">
              {selected.metrics.map((metric) => (
                <article key={metric.label} className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-sm font-medium text-slate-500">{metric.label}</p>
                  <p className="mt-2 text-2xl font-black tracking-tight">{metric.value}</p>
                  <p className="mt-1 text-xs text-slate-500">{metric.note}</p>
                </article>
              ))}
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-4 py-3">
                <h2 className="font-bold">Hoạt động minh họa</h2>
                <p className="mt-1 text-xs text-slate-500">Mã DEMO chỉ dùng để xem giao diện, không đại diện hồ sơ thật.</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr><th className="px-4 py-3">Mã mẫu</th><th className="px-4 py-3">Nội dung</th><th className="px-4 py-3">Trạng thái</th><th className="px-4 py-3">Thời điểm</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selected.records.map((record) => (
                      <tr key={record.code}>
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-bold text-blue-800">{record.code}</td>
                        <td className="px-4 py-3">{record.summary}</td>
                        <td className="whitespace-nowrap px-4 py-3">{record.status}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-500">{record.time}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        <footer className="border-t border-slate-200 pt-4 text-xs text-slate-500">
          Đây là môi trường xem trước. Không có thao tác lưu, thu tiền, điều khiển thiết bị hoặc thay đổi dữ liệu.
        </footer>
      </div>
    </main>
  );
}
