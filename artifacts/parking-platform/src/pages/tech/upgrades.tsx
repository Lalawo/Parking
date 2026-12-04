import { TechTicketBoard } from "@/components/tech/TechTicketBoard";

export default function TechUpgrades() {
  return <TechTicketBoard
    category="upgrade_proposal"
    eyebrow="Software Maintenance"
    title="Đề xuất nâng cấp hạ tầng"
    subtitle="Đề xuất thay thế/nâng cấp thiết bị hoặc phần mềm tại bãi. Đề xuất được gửi tới Super Admin để duyệt; trạng thái duyệt được cập nhật tại đây."
    newLabel="Tạo đề xuất nâng cấp"
    withDevice
    extraFields={[
      { key: "estimatedCost", label: "Chi phí dự kiến (VND)", placeholder: "Ví dụ: 180.000.000" },
      { key: "deviceCount", label: "Số thiết bị ảnh hưởng", placeholder: "Ví dụ: 6" },
    ]}
  />;
}
