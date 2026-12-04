const ALERT_TYPE_LABELS: Record<string, string> = {
  barrier_error: "Lỗi barie",
  camera_offline: "Camera mất kết nối",
  capacity_warning: "Cảnh báo sức chứa",
  deployment_failed_automatic_rollback_succeeded: "Triển khai lỗi, đã tự khôi phục",
  device_error: "Thiết bị báo lỗi",
  gateway_high_cpu: "Gateway quá tải CPU",
  gateway_offline: "Gateway mất kết nối",
  health_check_failed_rollback_queued: "Kiểm tra sức khỏe lỗi, đã xếp hàng khôi phục",
  local_core_heartbeat_missed: "Local Core mất tín hiệu",
  local_core_heartbeat_retention_failure: "Lỗi dọn dữ liệu heartbeat",
  local_core_heartbeat_retention_recovery: "Đã khôi phục dữ liệu heartbeat bị gián đoạn",
  local_core_version_unsupported: "Phiên bản Local Core không được hỗ trợ",
  lpr_accuracy_low: "Độ chính xác nhận diện biển số thấp",
  rollback_failed: "Khôi phục phiên bản thất bại",
  rollback_failed_and_deployment_stopped: "Khôi phục thất bại, đã dừng triển khai",
  signature_validation_failed: "Không xác thực được chữ ký",
  subscription_expiring: "Gói thuê bao sắp hết hạn",
  support_access_overdue: "Yêu cầu hỗ trợ quá hạn",
  sync_error: "Lỗi đồng bộ",
};

export function alertTypeLabel(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "Loại cảnh báo không xác định";
  return ALERT_TYPE_LABELS[value] ?? value;
}
