import { ArrowDownToLine, ArrowRight, ArrowUpFromLine, ShieldCheck } from "lucide-react";
import { Link } from "wouter";

const DIRECTIONS = [
  {
    title: "Ghi nhận xe vào",
    description: "Mở màn hình làn vào để quét hoặc nhập biển số thủ công khi camera không đọc được.",
    href: "/lot/entry",
    icon: ArrowDownToLine,
    testId: "link-manual-operation-entry",
  },
  {
    title: "Xử lý xe ra",
    description: "Mở màn hình làn ra để tra cứu lượt xe, xác minh và xử lý ngoại lệ theo quyền.",
    href: "/lot/exit",
    icon: ArrowUpFromLine,
    testId: "link-manual-operation-exit",
  },
];

export default function SiteAdminManualOperations() {
  return (
    <main className="mx-auto w-full max-w-5xl space-y-6" data-testid="site-admin-manual-operations">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Site Admin · Vận hành xe</p>
        <h1 className="mt-1 text-2xl font-bold text-foreground">Ghi nhận vào/ra thủ công</h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
          Chọn đúng chiều xe để tiếp tục trong màn hình làn chuẩn. Biển số nhập tay và các bước xác minh vẫn dùng cùng quy trình vận hành, không tạo lượt xe hay lịch sử riêng.
        </p>
      </header>

      <section className="grid gap-4 md:grid-cols-2" aria-label="Chọn chiều vận hành">
        {DIRECTIONS.map(({ title, description, href, icon: Icon, testId }) => (
          <Link
            key={href}
            href={href}
            data-testid={testId}
            className="group flex min-h-40 flex-col justify-between rounded-2xl border border-border bg-card p-5 transition-colors hover:border-primary/50 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-foreground">{title}</h2>
                <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">{description}</p>
              </div>
              <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            </div>
            <span className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-primary">
              Mở màn hình làn <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
            </span>
          </Link>
        ))}
      </section>

      <aside role="note" className="flex gap-3 rounded-xl border border-sky-500/25 bg-sky-500/5 p-4 text-sm leading-6 text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
        <p>
          <strong className="text-foreground">Kiểm soát an toàn:</strong> thao tác thủ công cần được thực hiện tại đúng làn, theo quyền hiện tại và có lý do khi quy trình yêu cầu. Nhật ký vẫn gắn với phiên xe gốc.
        </p>
      </aside>
    </main>
  );
}
