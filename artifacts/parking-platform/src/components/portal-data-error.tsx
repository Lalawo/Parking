import type { ReactNode } from "react";

type PortalDataErrorProps = {
  error: unknown;
  message: string;
  forbiddenMessage?: string;
  onRetry?: () => void;
  className?: string;
  children?: ReactNode;
  testId?: string;
};

function getPortalHttpStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const value = error as { status?: unknown; statusCode?: unknown; response?: { status?: unknown }; message?: unknown };
  const candidate = value.status ?? value.statusCode ?? value.response?.status;
  if (typeof candidate === "number") return candidate;
  if (typeof value.message === "string") {
    const match = value.message.match(/\b(?:HTTP|status|error)\s*[:(]?\s*(401|403)\b/i);
    if (match) return Number(match[1]);
  }
  return null;
}

export function PortalDataError({
  error,
  message,
  forbiddenMessage,
  onRetry,
  className = "",
  children,
  testId,
}: PortalDataErrorProps) {
  const status = getPortalHttpStatus(error);
  const expired = status === 401;
  const forbidden = status === 403;
  const content = expired
    ? "Phiên đăng nhập đã hết hạn hoặc không còn hợp lệ. Đăng nhập lại để tiếp tục."
    : forbidden
      ? forbiddenMessage ?? "Tài khoản hiện tại không được cấp quyền xem dữ liệu này. Hãy kiểm tra phạm vi đối tác, bãi hoặc khu vực được giao với quản trị viên."
      : message;

  return (
    <section role="alert" data-testid={testId} data-http-status={status ?? undefined}
      className={`rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-foreground ${className}`}>
      <p>{content}</p>
      {expired ? (
        <a href="/login" data-testid="portal-data-login-recovery" className="mt-3 inline-flex min-h-9 items-center rounded-lg bg-primary px-3 font-semibold text-primary-foreground">
          Đăng nhập lại
        </a>
      ) : onRetry ? (
        <button type="button" onClick={onRetry} className="mt-3 inline-flex min-h-9 items-center rounded-lg border border-border bg-background px-3 font-semibold">
          Thử tải lại
        </button>
      ) : null}
      {children}
    </section>
  );
}
