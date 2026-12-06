import { Page, useSites } from "./shared";
import { SyncPanel } from "./access";

/**
 * Technical view of the offline card snapshots: which version each site's Local Core has applied, how long the
 * cached list stays valid offline, and what a snapshot contains (fingerprints only, never raw UIDs).
 */
export default function CardSyncPage() {
  const { sites } = useSites();
  return <Page testId="page-cards-sync" eyebrow="ĐỒNG BỘ THIẾT BỊ" title="Đồng bộ thẻ xuống Local Core"
    description="Phiên bản gói thẻ của từng bãi, thời điểm Local Core tải và xác nhận áp dụng, hạn dùng khi mất kết nối. Gói mới do quản trị bãi, đối tác hoặc Super Admin tạo; thay đổi khóa, báo mất, thu hồi tự tạo gói mới.">
    <SyncPanel sites={sites} />
  </Page>;
}
