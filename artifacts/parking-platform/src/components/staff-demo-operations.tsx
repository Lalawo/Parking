import { Camera, VideoOff } from "lucide-react";

type Direction = "entry" | "exit";
type CameraKind = "anpr" | "overview";

function CameraIllustration({ direction, kind }: { direction: Direction; kind: CameraKind }) {
  const carX = direction === "entry" ? 122 : 166;
  return (
    <svg viewBox="0 0 320 180" className="h-full w-full" role="img" aria-label="Ảnh minh họa camera demo">
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#1d3544" />
          <stop offset="1" stopColor="#111b22" />
        </linearGradient>
        <linearGradient id="road" x2="0" y2="1">
          <stop stopColor="#28333a" />
          <stop offset="1" stopColor="#101619" />
        </linearGradient>
      </defs>
      <rect width="320" height="180" fill="url(#sky)" />
      <path d="M0 86h320v94H0z" fill="url(#road)" />
      <path d="M0 99h320M160 88 93 180m67-92 67 92" stroke="#89949a" strokeOpacity=".25" strokeWidth="2" />
      <path d="M157 112h6v16h-6zm0 27h6v18h-6z" fill="#d6bd65" opacity=".8" />
      <path d="M22 78h276" stroke="#d7dde0" strokeOpacity=".4" strokeWidth="2" />
      <path d="M248 45v38m14-38v38m-22-29h30" stroke="#e7edf0" strokeOpacity=".55" strokeWidth="2" />
      <path d="M236 83h40" stroke="#ef5350" strokeWidth="5" />
      <g transform={`translate(${kind === "anpr" ? carX : 104} ${kind === "anpr" ? 106 : 119})`}>
        <path d="M0 19 8 4h39l11 15v19H0z" fill={direction === "entry" ? "#327db1" : "#c2803f"} />
        <path d="m12 7-5 10h43L43 7z" fill="#8aa7b3" />
        <circle cx="13" cy="38" r="6" fill="#090d10" />
        <circle cx="46" cy="38" r="6" fill="#090d10" />
        <rect x="22" y="25" width="18" height="6" rx="1" fill="#eef1ec" />
      </g>
      {kind === "anpr" && <rect x={carX - 8} y="101" width="75" height="52" rx="4" fill="none" stroke="#55e6a5" strokeWidth="2" />}
      <text x="10" y="19" fill="#d7e0e4" fontSize="9" fontFamily="monospace">DEMO · {direction === "entry" ? "IN" : "OUT"} · {kind.toUpperCase()}</text>
      {kind === "anpr" && <text x="10" y="166" fill="#83f2b7" fontSize="10" fontFamily="monospace">51A-238.41 · 98%</text>}
    </svg>
  );
}

function CameraCard({ direction, kind }: { direction: Direction; kind: CameraKind }) {
  const label = direction === "entry" ? "Lối vào" : "Lối ra";
  const title = kind === "anpr" ? "Nhận diện biển số · ANPR" : "Toàn cảnh làn xe";
  return (
    <article data-testid="staff-camera-preview" className="overflow-hidden rounded-xl border border-border bg-card">
      <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
        <span className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          <Camera className="h-4 w-4 shrink-0 text-primary" />
          <span className="truncate">{label} · {title}</span>
        </span>
        <span className="shrink-0 rounded bg-amber-500/10 px-2 py-1 text-[10px] font-bold text-amber-600 dark:text-amber-400">DEMO</span>
      </header>
      <div className="aspect-video bg-slate-950">
        {import.meta.env.DEV
          ? <CameraIllustration direction={direction} kind={kind} />
          : <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-slate-400">
              <VideoOff className="h-7 w-7" />
              <span className="text-xs">Chưa có ảnh snapshot thật</span>
            </div>}
      </div>
      <p className="px-3 py-2 text-[11px] text-muted-foreground">
        {import.meta.env.DEV ? "Ảnh minh họa, không phải luồng camera thật" : "Chờ kết nối camera hoặc snapshot"}
      </p>
    </article>
  );
}

export function StaffCameraPreviews({ canEnter, canExit }: { canEnter: boolean; canExit: boolean }) {
  const cameras = (["entry", "exit"] as const)
    .filter((direction) => direction === "entry" ? canEnter : canExit)
    .flatMap((direction) => (["anpr", "overview"] as const).map((kind) => ({ direction, kind })));

  return (
    <section className="space-y-4" aria-label="Bản xem trước camera">
      {import.meta.env.DEV && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm text-amber-800 dark:text-amber-200" data-testid="staff-demo-banner">
          <strong>ẢNH CAMERA MINH HỌA</strong>
          <span className="ml-2">Chỉ dùng để xem bố cục; giao dịch bên dưới được tải riêng từ dữ liệu thật theo quyền của nhân viên.</span>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2" data-testid="staff-camera-grid">
        {cameras.map(({ direction, kind }) => <CameraCard key={`${direction}-${kind}`} direction={direction} kind={kind} />)}
      </div>
    </section>
  );
}
