export type PaymentProviderId = "momo" | "vnpay" | "sepay";
export type PaymentProviderCheckResult = "success" | "failed";

export type PaymentProviderLastCheck = {
  result: PaymentProviderCheckResult;
  note: string;
  checkedAt: string;
};

type ProviderSetting = {
  label: string;
  configured: boolean;
};

export type PaymentProviderReadiness = {
  id: PaymentProviderId;
  name: string;
  configurationStatus: "complete" | "incomplete";
  settings: ProviderSetting[];
  integrationImplemented: boolean;
  integrationNote: string;
  connectionCheck: {
    available: boolean;
    unavailableReason: string | null;
    lastResult: PaymentProviderCheckResult | null;
    lastNote: string | null;
    lastCheckedAt: string | null;
  };
};

function present(env: NodeJS.ProcessEnv, key: string): boolean {
  return Boolean(env[key]?.trim());
}

export function buildPaymentProviderReadiness(
  env: NodeJS.ProcessEnv,
  callbackUrl: string | null,
  hasMomoOrder: boolean,
  lastChecks: Partial<Record<PaymentProviderId, PaymentProviderLastCheck>>,
): PaymentProviderReadiness[] {
  const providers: Array<Omit<PaymentProviderReadiness, "configurationStatus" | "connectionCheck">> = [
    {
      id: "momo",
      name: "MoMo",
      settings: [
        { label: "Partner Code", configured: present(env, "MOMO_PARTNER_CODE") },
        { label: "Access Key", configured: present(env, "MOMO_ACCESS_KEY") },
        { label: "Secret Key", configured: present(env, "MOMO_SECRET_KEY") },
        { label: "Địa chỉ IPN công khai", configured: callbackUrl !== null },
      ],
      integrationImplemented: true,
      integrationNote: "Có thể kiểm tra an toàn bằng truy vấn chỉ đọc trên order MoMo đã có.",
    },
    {
      id: "vnpay",
      name: "VNPay",
      settings: [
        { label: "TMN Code", configured: present(env, "VNPAY_TMN_CODE") },
        { label: "Hash Secret", configured: present(env, "VNPAY_HASH_SECRET") },
      ],
      integrationImplemented: false,
      integrationNote: "Ứng dụng chưa có luồng thanh toán VNPay; chưa thể kiểm tra kết nối.",
    },
    {
      id: "sepay",
      name: "SePay",
      settings: [
        { label: "Mã ngân hàng", configured: present(env, "SEPAY_BANK_CODE") },
        { label: "Số tài khoản", configured: present(env, "SEPAY_BANK_ACCOUNT") },
        { label: "Tên tài khoản", configured: present(env, "SEPAY_ACCOUNT_NAME") },
        { label: "Webhook Secret", configured: present(env, "SEPAY_WEBHOOK_SECRET") },
      ],
      integrationImplemented: false,
      integrationNote: "Ứng dụng chưa có luồng thanh toán SePay; chưa thể kiểm tra kết nối.",
    },
  ];

  return providers.map((provider) => {
    const configured = provider.settings.every((setting) => setting.configured);
    const lastCheck = lastChecks[provider.id] ?? null;
    const available = provider.id === "momo" && configured && hasMomoOrder;
    let unavailableReason: string | null = null;
    if (provider.id === "momo" && !configured) {
      unavailableReason = "Hoàn tất các mục cấu hình MoMo trước khi kiểm tra.";
    } else if (provider.id === "momo" && !hasMomoOrder) {
      unavailableReason = "Cần có ít nhất một order MoMo thật để truy vấn trạng thái chỉ đọc.";
    } else if (provider.id !== "momo") {
      unavailableReason = "Nhà cung cấp này chưa hỗ trợ kiểm tra kết nối an toàn trong ứng dụng.";
    }

    return {
      ...provider,
      configurationStatus: configured ? "complete" as const : "incomplete" as const,
      connectionCheck: {
        available,
        unavailableReason,
        lastResult: lastCheck?.result ?? null,
        lastNote: lastCheck?.note ?? null,
        lastCheckedAt: lastCheck?.checkedAt ?? null,
      },
    };
  });
}
