import { useState } from "react";
import { Check, CircleAlert, Play, RotateCcw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";

type LaneWorkflowDemoProps = {
  direction: "entry" | "exit";
};

const examples = {
  entry: {
    title: "Demo xe vào",
    description: "Từ nhận diện đến phiếu lượt gửi.",
    plate: "51A-123.45",
    summary: "Ô tô · Làn vào 1 · 08:30",
    steps: [
      { title: "Xe đến làn", detail: "Mô phỏng xe tiến vào vùng camera." },
      { title: "Kiểm tra biển số", detail: "Đối chiếu 51A-123.45 trước khi ghi nhận." },
      { title: "Tạo phiếu demo", detail: "Hiển thị mã lượt mẫu, không lưu phiên thật." },
    ],
    final: "DEMO-IN-0001",
    safety: "Không gửi sự kiện tới Local Core, không tạo phiên thật và không điều khiển barie.",
  },
  exit: {
    title: "Demo xe ra",
    description: "Từ tìm phiên đến xác nhận xe đã qua.",
    plate: "51A-123.45",
    summary: "Phiên DEMO-OUT-0001 · vào 08:30 · phí minh họa 30.000 ₫",
    steps: [
      { title: "Tìm phiên đang gửi", detail: "Mô phỏng tìm thấy phiên khớp biển số." },
      { title: "Kiểm tra khoản phí", detail: "Phí 30.000 ₫ chỉ là số minh họa." },
      { title: "Xác nhận thanh toán demo", detail: "Mô phỏng tiền mặt; không tạo giao dịch." },
      { title: "Xác nhận xe đã qua", detail: "Mô phỏng bước cuối; không gửi lệnh tới barie." },
    ],
    final: "DEMO-OUT-0001",
    safety: "Không thu tiền, không tạo QR, không cấp quyền ra thật, không mở barie và không kết thúc phiên thật.",
  },
} as const;

export function LaneWorkflowDemo({ direction }: LaneWorkflowDemoProps) {
  const demo = examples[direction];
  const [step, setStep] = useState(0);
  const complete = step >= demo.steps.length;

  const start = () => setStep(1);
  const advance = () => setStep((current) => Math.min(current + 1, demo.steps.length));
  const reset = () => setStep(0);

  return (
    <section className="mx-auto mt-4 max-w-7xl rounded-2xl border border-dashed border-amber-400/60 bg-amber-50/70 text-amber-950 dark:bg-amber-950/20 dark:text-amber-100" data-testid={`lane-demo-${direction}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <span className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-200/70 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100"><Play className="h-4 w-4" /></span>
          <span><strong className="block text-sm">{demo.title}</strong><span className="mt-0.5 block text-xs opacity-80">{demo.description}</span></span>
        </span>
        <span className="rounded-full border border-amber-500/40 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider">Demo · không ghi dữ liệu thật</span>
      </div>
      <div className="border-t border-amber-300/60 p-4 sm:p-5">
        <div className="grid gap-4 lg:grid-cols-[1fr_auto] lg:items-start">
          <div>
            <p className="font-mono text-xl font-black tracking-wide" data-testid={`lane-demo-plate-${direction}`}>{demo.plate}</p>
            <p className="mt-1 text-sm opacity-80">{demo.summary}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {step === 0 ? (
              <Button type="button" size="sm" onClick={start} data-testid={`lane-demo-start-${direction}`}>Chạy demo</Button>
            ) : complete ? (
              <Button type="button" size="sm" variant="outline" onClick={reset} data-testid={`lane-demo-replay-${direction}`}><RotateCcw className="mr-2 h-4 w-4" />Chạy lại</Button>
            ) : (
              <>
                <Button type="button" size="sm" onClick={advance} data-testid={`lane-demo-next-${direction}`}>Tiếp tục demo</Button>
                <Button type="button" size="sm" variant="outline" onClick={reset}>Đặt lại</Button>
              </>
            )}
          </div>
        </div>
        <ol className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-label={`Các bước ${demo.title.toLocaleLowerCase("vi")}`}>
          {demo.steps.map((item, index) => {
            const done = complete || index < step;
            const current = !complete && index === step - 1;
            return (
              <li key={item.title} className={`rounded-xl border p-3 ${done ? "border-emerald-500/40 bg-emerald-100/60 dark:bg-emerald-950/30" : "border-amber-300/70 bg-white/50 dark:bg-black/10"}`} data-testid={`lane-demo-step-${direction}-${index + 1}`}>
                <p className="flex items-center gap-2 text-xs font-bold">
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${done ? "bg-emerald-700 text-white" : "bg-amber-200 text-amber-950 dark:bg-amber-900 dark:text-amber-100"}`}>
                    {done ? <Check className="h-3.5 w-3.5" /> : index + 1}
                  </span>
                  {item.title}
                </p>
                <p className="mt-2 text-xs leading-relaxed opacity-80">{item.detail}</p>
                {current && <p className="mt-2 text-[10px] font-extrabold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">Đang thực hiện</p>}
              </li>
            );
          })}
        </ol>
        {complete && (
          <p className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-100/60 p-3 text-sm font-semibold dark:bg-emerald-950/30" role="status" data-testid={`lane-demo-complete-${direction}`}>
            <ShieldCheck className="h-4 w-4 shrink-0" />Hoàn tất mô phỏng · mã {demo.final}
          </p>
        )}
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-200/50 p-3 text-xs leading-relaxed dark:bg-amber-900/30" role="note">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />{demo.safety}
        </p>
      </div>
    </section>
  );
}
