import { Link } from "wouter";
import { Building2, Mail, MapPin, Phone, RefreshCw } from "lucide-react";
import { getListPartnersQueryKey, useListPartners } from "@workspace/api-client-react";
import { PortalDataError } from "@/components/portal-data-error";

export default function PartnerOrganization() {
  const query = useListPartners({ query: { queryKey: getListPartnersQueryKey(), refetchInterval: 300_000 } });
  const partner = query.data?.[0];
  return <main className="space-y-5" data-testid="partner-organization-workspace">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Organization · Partner Portal</p><h1 className="mt-1 text-2xl font-bold">Thông tin tổ chức</h1><p className="mt-1 text-sm text-muted-foreground">Hồ sơ hiển thị chỉ thuộc đối tác đang đăng nhập. Thông tin pháp lý được Super Admin quản lý để bảo toàn tính nhất quán.</p></div>
      <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching} className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-50" data-testid="button-refresh-partner-organization"><RefreshCw className="h-4 w-4" />Làm mới</button>
    </header>
    {query.isError ? <PortalDataError error={query.error} message="Không tải được hồ sơ tổ chức." onRetry={() => void query.refetch()} /> :
      query.isLoading ? <p role="status" className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Đang tải hồ sơ…</p> :
      !partner ? <section className="rounded-2xl border border-border bg-card p-10 text-center"><Building2 className="mx-auto h-9 w-9 text-muted-foreground" /><h2 className="mt-3 font-semibold">Chưa có hồ sơ tổ chức được liên kết</h2><p className="mt-1 text-sm text-muted-foreground">Liên hệ Super Admin để gắn tài khoản này với hồ sơ đối tác.</p></section> :
      <section className="grid gap-4 lg:grid-cols-[1.2fr_.8fr]">
        <article className="rounded-2xl border border-border bg-card p-5">
          <div className="flex items-start gap-3"><span className="rounded-xl bg-primary/10 p-3 text-primary"><Building2 className="h-5 w-5" /></span><div><h2 className="text-lg font-bold">{partner.companyName}</h2><p className="text-sm text-muted-foreground">Mã đối tác: {partner.partnerCode ?? "—"}</p></div></div>
          <dl className="mt-5 grid gap-4 sm:grid-cols-2">
            <div><dt className="text-xs text-muted-foreground">Mã số thuế</dt><dd className="mt-1 font-medium">{partner.taxCode || "Chưa cập nhật"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Người liên hệ</dt><dd className="mt-1 font-medium">{partner.contactPerson || "Chưa cập nhật"}</dd></div>
            <div><dt className="flex items-center gap-1 text-xs text-muted-foreground"><Mail className="h-3.5 w-3.5" />Email</dt><dd className="mt-1 font-medium">{partner.email || "Chưa cập nhật"}</dd></div>
            <div><dt className="flex items-center gap-1 text-xs text-muted-foreground"><Phone className="h-3.5 w-3.5" />Điện thoại</dt><dd className="mt-1 font-medium">{partner.phone || "Chưa cập nhật"}</dd></div>
            <div className="sm:col-span-2"><dt className="flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="h-3.5 w-3.5" />Địa chỉ</dt><dd className="mt-1 font-medium">{[partner.address, partner.city].filter(Boolean).join(", ") || "Chưa cập nhật"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Trạng thái</dt><dd className="mt-1 font-medium">{partner.status}</dd></div>
          </dl>
        </article>
        <aside className="space-y-3 rounded-2xl border border-border bg-card p-5">
          <h2 className="font-semibold">Yêu cầu cập nhật hồ sơ</h2>
          <p className="text-sm text-muted-foreground">Thay đổi tên pháp lý, mã số thuế, địa chỉ hoặc đầu mối liên hệ cần được ghi nhận và xác nhận bởi bộ phận quản trị.</p>
          <Link href="/support/requests" className="inline-flex rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Tạo yêu cầu cập nhật</Link>
          <Link href="/partner/staff" className="block text-sm font-semibold text-primary underline">Quản lý người dùng tổ chức</Link>
        </aside>
      </section>}
  </main>;
}
