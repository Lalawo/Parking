export const CASH_CONFIRMATION_DENIAL_REASONS = [
  { code: "session_inactive", label: "Phiên xe không còn hoạt động" },
  { code: "lot_scope_denied", label: "Phiên ngoài phạm vi bãi" },
  { code: "cash_disabled", label: "Bãi không bật thanh toán tiền mặt" },
  { code: "transaction_not_pending", label: "Giao dịch không còn chờ xác nhận" },
  { code: "amount_mismatch", label: "Số tiền giao dịch không khớp" },
  { code: "cashier_shift_required", label: "Nhân viên chưa mở ca" },
] as const;

export type CashConfirmationDenialReasonCode =
  (typeof CASH_CONFIRMATION_DENIAL_REASONS)[number]["code"];
