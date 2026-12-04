import {
  useCheckPaymentProviderConnection,
  useGetPaymentProviderConfiguration,
  getGetPaymentProviderConfigurationQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, CircleX, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react";

function formatCheckedAt(value: string): string {
  return new Date(value).toLocaleString("vi-VN");
}

export function PaymentProviderConfigurationPanel() {
  const queryClient = useQueryClient();
  const configuration = useGetPaymentProviderConfiguration({
    query: {
      queryKey: getGetPaymentProviderConfigurationQueryKey(),
      refetchOnWindowFocus: true,
    },
    request: { cache: "no-store" },
  });
  const connectionCheck = useCheckPaymentProviderConnection({
    mutation: {
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: getGetPaymentProviderConfigurationQueryKey() });
      },
    },
  });

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4 sm:p-5" aria-labelledby="payment-provider-config-heading" data-testid="payment-provider-configuration">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="payment-provider-config-heading" className="flex items-center gap-2 text-base font-bold text-foreground">
            <ShieldCheck className="h-4 w-4 text-primary" />
            Trạng thái cấu hình cổng thanh toán
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Chỉ hiển thị cấu hình nào đã có; không gửi hay hiển thị giá trị khóa bí mật.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void configuration.refetch()}
          disabled={configuration.isFetching}
          className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary disabled:opacity-50"
          data-testid="button-refresh-payment-provider-config"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${configuration.isFetching ? "animate-spin" : ""}`} />
          Làm mới
        </button>
      </div>

      {configuration.isLoading ? (
        <div role="status" className="rounded-xl border border-border bg-background p-4 text-sm text-muted-foreground">
          Đang tải trạng thái cấu hình…
        </div>
      ) : configuration.isError ? (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Không tải được trạng thái cổng thanh toán.{" "}
          <button type="button" onClick={() => void configuration.refetch()} className="font-semibold underline">Thử lại</button>
        </div>
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-3">
            {(configuration.data?.providers ?? []).map((provider) => (
              <article key={provider.id} className="rounded-xl border border-border bg-background p-4" data-testid={`payment-provider-${provider.id}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-foreground">{provider.name}</h3>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {provider.integrationImplemented ? "Đã tích hợp" : "Chưa tích hợp luồng thanh toán"}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full border px-2 py-1 text-[10px] font-bold ${
                    provider.configurationStatus === "complete"
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                  }`}>
                    {provider.configurationStatus === "complete" ? "Đủ cấu hình" : "Thiếu cấu hình"}
                  </span>
                </div>

                <ul className="mt-4 space-y-2">
                  {provider.settings.map((setting) => (
                    <li key={setting.label} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-muted-foreground">{setting.label}</span>
                      <span className={`inline-flex items-center gap-1 font-medium ${setting.configured ? "text-emerald-300" : "text-amber-300"}`}>
                        {setting.configured
                          ? <><CheckCircle2 className="h-3.5 w-3.5" />Đã có</>
                          : <><AlertCircle className="h-3.5 w-3.5" />Còn thiếu</>}
                      </span>
                    </li>
                  ))}
                </ul>

                <p className="mt-3 min-h-8 text-[11px] leading-4 text-muted-foreground">{provider.integrationNote}</p>

                {provider.connectionCheck.available ? (
                  <button
                    type="button"
                    onClick={() => connectionCheck.mutate({ provider: provider.id })}
                    disabled={connectionCheck.isPending}
                    className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    data-testid={`button-check-${provider.id}-connection`}
                  >
                    {connectionCheck.isPending && connectionCheck.variables?.provider === provider.id
                      ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      : <RefreshCw className="h-3.5 w-3.5" />}
                    Kiểm tra kết nối
                  </button>
                ) : (
                  <p className="mt-3 rounded-lg border border-border bg-card px-3 py-2 text-[11px] leading-4 text-muted-foreground">
                    {provider.connectionCheck.unavailableReason}
                  </p>
                )}

                {provider.connectionCheck.lastCheckedAt && (
                  <div className="mt-3 border-t border-border pt-3" data-testid={`payment-provider-${provider.id}-last-check`}>
                    <p className={`flex items-center gap-1.5 text-xs font-semibold ${
                      provider.connectionCheck.lastResult === "success" ? "text-emerald-300" : "text-red-300"
                    }`}>
                      {provider.connectionCheck.lastResult === "success"
                        ? <CheckCircle2 className="h-3.5 w-3.5" />
                        : <CircleX className="h-3.5 w-3.5" />}
                      {provider.connectionCheck.lastResult === "success" ? "Kiểm tra thành công" : "Kiểm tra thất bại"}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">{provider.connectionCheck.lastNote}</p>
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      Lần kiểm tra: {formatCheckedAt(provider.connectionCheck.lastCheckedAt)}
                    </p>
                  </div>
                )}
              </article>
            ))}
          </div>

          {connectionCheck.isError && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
              Không thực hiện được kiểm tra. Hãy làm mới trạng thái rồi thử lại.
            </p>
          )}
        </>
      )}
    </section>
  );
}
