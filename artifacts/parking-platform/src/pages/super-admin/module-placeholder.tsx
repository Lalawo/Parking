import { useMemo, useState } from "react";
import { Link, useSearch } from "wouter";
import { ArrowRight, CheckCircle2, Construction } from "lucide-react";
import { Page, Panel } from "@/pages/cards/shared";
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
  return { name: path, hint: undefined, group: "" };
}

/** Site and Parking Lot deployment, in order. `href` is where each step is done today. */
const DEPLOYMENT_STEPS: Array<{ slug: string; title: string; detail: string; href: string; where: string }> = [
  { slug: "create-site", title: "Create Site", detail: "Nhập Partner, địa chỉ, thông tin địa điểm và người quản lý.", href: moduleHref("create-site"), where: "Create Site" },
  { slug: "create-parking-lot", title: "Create Parking Lot", detail: "Chọn Site, Parking Model, Parking Lot Type và thông tin bãi.", href: "/super-admin/parking-lots", where: "Parking Lot Management" },
  { slug: "generate-parking-structure", title: "Generate Parking Structure", detail: "Sinh khu vực và làn Entry / Exit theo cấu hình.", href: "/super-admin/site-configuration", where: "Site Configuration Overview" },
  { slug: "generate-device-requirements", title: "Generate Device Requirements", detail: "Sinh danh sách thiết bị yêu cầu theo Parking Model.", href: "/super-admin/lot-templates", where: "Parking Model List" },
  { slug: "device-assignment", title: "Device Assignment", detail: "Chọn thiết bị vật lý từ Device Inventory để gán vào Site, Parking Lot hoặc Lane.", href: "/super-admin/lane-equipment", where: "Lane Assignment" },
  { slug: "device-configuration", title: "Device Configuration", detail: "Cấu hình IP, giao thức, thông số camera, controller, barrier và kết nối.", href: "/super-admin/camera-config", where: "Camera Technical Configuration" },
  { slug: "commissioning-activation", title: "Commissioning & Activation", detail: "Kiểm tra, chạy thử, nghiệm thu và kích hoạt.", href: "/super-admin/approvals", where: "Site Approval" },
];
const DEPLOYMENT_PAGES: Record<string, number> = { "create-site": 0, "create-parking-lot": 1, "site-deployment-commissioning": -1 };

/** Tabs of the Parking Model form, in order. */
const PARKING_MODEL_TABS: Array<{ title: string; content: string; fields: string[] }> = [
  { title: "Basic Information", content: "Model Code, Name, Description, Status", fields: ["Model Code", "Model Name", "Description", "Status"] },
  { title: "Parking Operation", content: "Loại hình bãi, quy tắc vận hành, phí, sức chứa", fields: ["Loại hình bãi", "Quy tắc vận hành", "Biểu phí áp dụng", "Sức chứa"] },
  { title: "Vehicle Configuration", content: "Loại phương tiện, điều kiện tiếp nhận", fields: ["Loại phương tiện", "Điều kiện tiếp nhận"] },
  { title: "Lane & Access", content: "Làn vào/ra, Access Control Method, kiểm tra quyền", fields: ["Số làn vào", "Số làn ra", "Access Control Method", "Kiểm tra quyền"] },
  { title: "Parking Workflow", content: "Quy trình vào, ra, thanh toán, ngoại lệ, offline", fields: ["Quy trình vào", "Quy trình ra", "Thanh toán", "Xử lý ngoại lệ", "Chế độ offline"] },
  { title: "Device Requirements", content: "Thiết bị bắt buộc/tùy chọn, số lượng, vị trí", fields: ["Thiết bị bắt buộc", "Thiết bị tùy chọn", "Số lượng", "Vị trí lắp đặt"] },
  { title: "Review & Publish", content: "Kiểm tra, version, phê duyệt, phát hành", fields: ["Kiểm tra cấu hình", "Version", "Phê duyệt", "Phát hành"] },
];
const PARKING_MODEL_PAGES = new Set(["create-edit-parking-model", "parking-model-detail-360"]);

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

function ParkingModelForm() {
  const [tab, setTab] = useState(0);
  const active = PARKING_MODEL_TABS[tab];
  return <Panel title="Form Parking Model" description="Bố cục 7 tab của form tạo / sửa Parking Model. Chưa lưu được: dữ liệu mô hình chưa có API." testId="panel-parking-model-form">
    <div className="flex flex-wrap gap-1.5 pb-2" role="tablist" aria-label="Các tab form Parking Model">
      {PARKING_MODEL_TABS.map((item, index) => <button key={item.title} type="button" role="tab" aria-selected={index === tab}
        onClick={() => setTab(index)} data-testid={`tab-parking-model-${index + 1}`}
        className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold ${index === tab ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
        {String(index + 1).padStart(2, "0")}. {item.title}
      </button>)}
    </div>
    <div role="tabpanel" className="mt-3 rounded-xl border p-4">
      <p className="text-sm font-bold">{String(tab + 1).padStart(2, "0")}. {active.title}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{active.content}</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {active.fields.map((field) => <label key={field} className="block text-xs font-semibold">
          {field}
          <input disabled placeholder="Chưa nhập được" className="mt-1 block h-9 w-full cursor-not-allowed rounded-lg border bg-muted/40 px-3 text-sm" />
        </label>)}
      </div>
      <div className="mt-4 flex justify-between">
        <button type="button" disabled={tab === 0} onClick={() => setTab(tab - 1)} className="rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-40">Tab trước</button>
        <button type="button" disabled={tab === PARKING_MODEL_TABS.length - 1} onClick={() => setTab(tab + 1)} className="rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-40">Tab sau</button>
      </div>
    </div>
  </Panel>;
}

export default function SuperAdminModulePlaceholder() {
  const search = useSearch();
  const slug = new URLSearchParams(search).get("page") ?? "";
  const located = useMemo(() => locate(slug), [slug]);

  if (!located) return <Page eyebrow="Super Admin" title="Không tìm thấy chức năng" testId="page-super-admin-module">
    <Panel><p className="text-sm text-muted-foreground">Đường dẫn này không ứng với mục nào trong menu. Chọn chức năng từ menu bên trái.</p></Panel>
  </Page>;

  const { item, group, folder } = located;
  const related = item.related ?? [];
  const siblings = groups.find((candidate) => candidate.label === group)!.items
    .filter((candidate) => candidate.folder === folder && candidate !== item);
  const deploymentStep = DEPLOYMENT_PAGES[slug];

  return <Page title={item.hint ?? item.name} testId="page-super-admin-module"
    description={<>Màn hình <b>{item.name}</b> đang được xây dựng. Trong lúc chờ, các trang bên dưới đang làm phần việc này.</>}>
    <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" data-testid="text-module-status">
      <Construction className="h-4 w-4 shrink-0" />
      Chức năng đang xây dựng · {group}{folder ? ` › ${folder}` : ""}
    </div>

    {deploymentStep !== undefined && <DeploymentWorkflow current={deploymentStep} />}
    {PARKING_MODEL_PAGES.has(slug) && <ParkingModelForm />}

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
            {sibling.path === SUPER_ADMIN_MODULE_PATH
              ? <span className="shrink-0 rounded border px-1.5 text-[10px] text-muted-foreground">đang xây dựng</span>
              : <span className="shrink-0 rounded border border-emerald-300 px-1.5 text-[10px] text-emerald-700">đang chạy</span>}
          </Link>
        </li>)}
      </ul>
    </Panel>}
  </Page>;
}
