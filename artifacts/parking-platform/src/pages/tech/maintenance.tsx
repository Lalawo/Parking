import { TechTicketBoard } from "@/components/tech/TechTicketBoard";

export default function TechMaintenance() {
  return <TechTicketBoard
    category="maintenance"
    eyebrow="Software & Device Maintenance"
    title="Phiếu bảo trì thiết bị"
    subtitle="Tạo và theo dõi phiếu bảo trì cho camera, barrier, cảm biến và Local Core. Phiếu được lưu vào hệ thống hỗ trợ, có SLA theo mức ưu tiên và lịch sử xử lý."
    newLabel="Tạo phiếu bảo trì"
    withDevice
  />;
}
