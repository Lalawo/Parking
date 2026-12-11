import { useMemo } from "react";
import { Link, Redirect, useSearch } from "wouter";
import { ArrowRight, CheckCircle2, Construction } from "lucide-react";
import { Page, Panel } from "@/pages/cards/shared";
import { MasterModuleView } from "./master/master-module";
import { MODULE_VIEWS } from "./master/specs";
import { DATA_VIEWS, DataView } from "./master/data-views";
import { CUSTOMER_VEHICLE_VIEWS } from "./customer-vehicle";
import { PORTAL_NAV_GROUPS, SUPER_ADMIN_MODULE_PATH, type PortalNavItem, type PortalRoutePath } from "@/store/portal-routes";

/**
 * The page behind every Super Admin menu entry whose own screen is not built yet. It names the entry, says what it
 * will hold, and links the working pages that cover the job today. Site deployment and Parking Model entries also
 * show the agreed workflow and form layout, so the screens can be built against them.
 */

type Located = { item: PortalNavItem; group: string; folder?: string };

const groups = PORTAL_NAV_GROUPS.super_admin;
const moduleHref = (slug: string) => `${SUPER_ADMIN_MODULE_PATH}?page=${slug}`;

function locate(slug: string): Located | null {
  for (const group of groups) {
    const item = group.items.find((candidate) => candidate.path === SUPER_ADMIN_MODULE_PATH && candidate.query === `page=${slug}`);
    if (item) return { item, group: group.label, folder: item.folder };
  }
  return null;
}

/** Menu name of a working page, so related links read like the menu. */
function liveName(path: PortalRoutePath) {
  for (const group of groups) {
    const item = group.items.find((candidate) => candidate.path === path && !candidate.query);
    if (item) return { name: item.name, hint: item.hint, group: group.label.replace(/^\d+\s*·\s*/, "") };
  }
  // Pages that only appear in the menu with a tab (e.g. Card Assignments): name them by their menu group.
  for (const group of groups) {
    const item = group.items.find((candidate) => candidate.path === path);
    if (item) return { name: item.hint ?? item.name, hint: item.hint, group: group.label.replace(/^\d+\s*·\s*/, "") };
  }
  return { name: path, hint: undefined, group: "" };
}

/** Site and Parking Lot deployment, in order. `href` is where each step is done today. */
const wizard = (step: number) => `/super-admin/site-deployment?step=${step}`;
const DEPLOYMENT_STEPS: Array<{ slug: string; title: string; detail: string; href: string; where: string }> = [
  { slug: "create-site", title: "Create Site", detail: "Nhập Partner, địa chỉ, thông tin địa điểm và người quản lý.", href: wizard(1), where: "Triển khai · bước 1" },
  { slug: "create-parking-lot", title: "Create Parking Lot", detail: "Chọn Site và Parking Model đã phát hành (ví dụ Smart Parking ANPR), nhập thông tin bãi.", href: wizard(2), where: "Triển khai · bước 2" },
  { slug: "generate-parking-structure", title: "Generate Parking Structure", detail: "Tự tạo các làn Entry / Exit theo Parking Model.", href: wizard(3), where: "Triển khai · bước 3" },
  { slug: "generate-device-requirements", title: "Generate Device Requirements", detail: "Sinh danh sách thiết bị theo phần C của Parking Model và số làn.", href: wizard(4), where: "Triển khai · bước 4" },
  { slug: "device-assignment", title: "Device Assignment", detail: "Gán Camera, Barrier, Controller, Edge Computer từ Device Inventory vào Site, bãi hoặc làn.", href: wizard(5), where: "Triển khai · bước 5" },
  { slug: "device-configuration", title: "Device Configuration", detail: "IP, giao thức, cấu hình camera, kết nối controller.", href: wizard(6), where: "Triển khai · bước 6" },
  { slug: "commissioning-activation", title: "Commissioning & Activation", detail: "Kiểm tra kết nối, chạy thử, nghiệm thu rồi kích hoạt.", href: wizard(7), where: "Triển khai · bước 7" },
];
const DEPLOYMENT_PAGES: Record<string, number> = { "site-deployment-commissioning": 6 };
/** Former menu entries, now steps 1 and 2 of Site & Parking Lot Deployment (old links and bookmarks still land there). */
const MOVED_PAGES: Record<string, string> = { "create-site": wizard(1), "create-parking-lot": wizard(2) };

function DeploymentWorkflow({ current }: { current: number }) {
  return <Panel title="Quy trình triển khai Site và Parking Lot" description="7 bước, theo thứ tự. Mỗi bước mở trang đang dùng cho việc đó." testId="panel-site-deployment-workflow">
    <ol className="space-y-2">
      {DEPLOYMENT_STEPS.map((step, index) => <li key={step.slug}>
        <Link href={step.href} data-testid={`link-deployment-step-${index + 1}`}
          className={`flex items-start gap-3 rounded-xl border p-3 transition-colors hover:border-primary/50 hover:bg-muted/40 ${index === current ? "border-primary bg-primary/5" : ""}`}>
          <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-black ${index === current ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}>{index + 1}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">{step.title}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">{step.detail}</span>
          </span>
          <span className="hidden shrink-0 items-center gap-1 self-center text-[11px] font-semibold text-primary sm:flex">{step.where}<ArrowRight className="h-3.5 w-3.5" /></span>
        </Link>
      </li>)}
    </ol>
  </Panel>;
}

export default function SuperAdminModulePlaceholder() {
  const search = useSearch();
  const slug = new URLSearchParams(search).get("page") ?? "";
  const located = useMemo(() => locate(slug), [slug]);

  if (!located && MOVED_PAGES[slug]) return <Redirect to={MOVED_PAGES[slug]} replace />;
  if (!located) return <Page eyebrow="Super Admin" title="Không tìm thấy chức năng" testId="page-super-admin-module">
    <Panel><p className="text-sm text-muted-foreground">Đường dẫn này không ứng với mục nào trong menu. Chọn chức năng từ menu bên trái.</p></Panel>
  </Page>;

  const { item, group, folder } = located;
  const related = item.related ?? [];
  const siblings = groups.find((candidate) => candidate.label === group)!.items
    .filter((candidate) => candidate.folder === folder && candidate !== item);
  const deploymentStep = DEPLOYMENT_PAGES[slug];
  const view = MODULE_VIEWS[slug];
  const dataView = DATA_VIEWS[slug];
  const isBuilt = (candidate: PortalNavItem) => {
    if (candidate.path !== SUPER_ADMIN_MODULE_PATH) return true;
    const key = new URLSearchParams(candidate.query ?? "").get("page") ?? "";
    return Boolean(MODULE_VIEWS[key] || DATA_VIEWS[key] || CUSTOMER_VEHICLE_VIEWS[key]);
  };
  const customerView = CUSTOMER_VEHICLE_VIEWS[slug];

  if (customerView) return <Page title={item.hint ?? item.name} testId="page-super-admin-module">
    {customerView()}
    {related.length > 0 && <p className="text-xs text-muted-foreground">Liên quan: {related.map((path, index) => <span key={path}>{index ? " · " : ""}<Link href={path} className="font-semibold text-emerald-700 hover:underline">{liveName(path).name}</Link></span>)}</p>}
  </Page>;

  if (view) return <Page title={item.hint ?? item.name} testId="page-super-admin-module">
    {deploymentStep !== undefined && <DeploymentWorkflow current={deploymentStep} />}
    <MasterModuleView view={view} />
    {related.length > 0 && <p className="text-xs text-muted-foreground">Liên quan: {related.map((path, index) => <span key={path}>{index ? " · " : ""}<Link href={path} className="font-semibold text-emerald-700 hover:underline">{liveName(path).name}</Link></span>)}</p>}
  </Page>;

  if (dataView) return <Page title={item.hint ?? item.name} testId="page-super-admin-module">
    {deploymentStep !== undefined && <DeploymentWorkflow current={deploymentStep} />}
    <DataView key={slug} spec={dataView} />
    {related.length > 0 && <p className="text-xs text-muted-foreground">Liên quan: {related.map((path, index) => <span key={path}>{index ? " · " : ""}<Link href={path} className="font-semibold text-emerald-700 hover:underline">{liveName(path).name}</Link></span>)}</p>}
  </Page>;

  return <Page title={item.hint ?? item.name} testId="page-super-admin-module"
    description={<>Màn hình <b>{item.name}</b> đang được xây dựng. Trong lúc chờ, các trang bên dưới đang làm phần việc này.</>}>
    <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" data-testid="text-module-status">
      <Construction className="h-4 w-4 shrink-0" />
      Chức năng đang xây dựng · {group}{folder ? ` › ${folder}` : ""}
    </div>

    {deploymentStep !== undefined && <DeploymentWorkflow current={deploymentStep} />}

    {related.length > 0 && <Panel title="Dùng trang hiện có" description="Các trang đang chạy, làm được một phần hoặc toàn bộ việc này." testId="panel-module-related">
      <div className="grid gap-2 sm:grid-cols-2">
        {related.map((path) => {
          const target = liveName(path);
          return <Link key={path} href={path} data-testid={`link-module-related-${path.replaceAll("/", "-").replace(/^-/, "")}`}
            className="flex items-center gap-3 rounded-xl border p-3 hover:border-primary/50 hover:bg-muted/40">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{target.name}</span>
              <span className="block truncate text-[11px] text-muted-foreground">{[target.group, target.hint].filter(Boolean).join(" · ")}</span>
            </span>
            <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
          </Link>;
        })}
      </div>
    </Panel>}

    {siblings.length > 0 && <Panel title={folder ?? group.replace(/^\d+\s*·\s*/, "")} description="Các mục cùng nhóm trong menu.">
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {siblings.map((sibling) => <li key={`${sibling.path}?${sibling.query ?? ""}`}>
          <Link href={`${sibling.path}${sibling.query ? `?${sibling.query}` : ""}`} className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm hover:bg-muted">
            <span className="truncate">{sibling.name}</span>
            {!isBuilt(sibling)
              ? <span className="shrink-0 rounded border px-1.5 text-[10px] text-muted-foreground">đang xây dựng</span>
              : <span className="shrink-0 rounded border border-emerald-300 px-1.5 text-[10px] text-emerald-700">đang chạy</span>}
          </Link>
        </li>)}
      </ul>
    </Panel>}
  </Page>;
}
