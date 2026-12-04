import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

/**
 * Promise-based replacement for window.prompt: a proper in-app form with validation.
 * Usage: `const reason = await askText("Lý do (tối thiểu 8 ký tự):");` → string | null.
 * A minimum length is read from the message ("8 ký tự") unless given explicitly.
 */
type Request = { message: string; defaultValue: string; minLength: number; resolve: (value: string | null) => void };

let enqueue: ((request: Request) => void) | null = null;

export function askText(message: string, defaultValue = "", options: { minLength?: number } = {}): Promise<string | null> {
  const parsed = /(\d+)\s*ký tự/i.exec(message);
  const minLength = options.minLength ?? (parsed ? Number(parsed[1]) : 1);
  if (!enqueue) return Promise.resolve(window.prompt(message, defaultValue));
  return new Promise((resolve) => enqueue!({ message, defaultValue, minLength, resolve }));
}

export function PromptDialogHost() {
  const [request, setRequest] = useState<Request | null>(null);
  const [value, setValue] = useState("");
  useEffect(() => {
    enqueue = (next) => { setValue(next.defaultValue); setRequest(next); };
    return () => { enqueue = null; };
  }, []);
  const close = (result: string | null) => {
    request?.resolve(result);
    setRequest(null);
  };
  const trimmed = value.trim();
  const tooShort = trimmed.length < (request?.minLength ?? 1);
  return (
    <Dialog open={Boolean(request)} onOpenChange={(open) => { if (!open) close(null); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Cần thêm thông tin</DialogTitle>
          <DialogDescription>{request?.message}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => { event.preventDefault(); if (!tooShort) close(trimmed); }} className="space-y-2">
          <textarea
            autoFocus
            rows={3}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            aria-label={request?.message}
          />
          <p className={`text-xs ${tooShort && value ? "text-destructive" : "text-muted-foreground"}`}>
            {request && request.minLength > 1 ? `Tối thiểu ${request.minLength} ký tự · hiện có ${trimmed.length}` : "Bắt buộc nhập"}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(null)}>Hủy</Button>
            <Button type="submit" disabled={tooShort}>Xác nhận</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
