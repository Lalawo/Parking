import { cn } from "@/lib/utils";

export function StatusBadge({ status }: { status: string }) {
  const getStyles = () => {
    switch (status.toLowerCase()) {
      case 'active':
      case 'online':
      case 'completed':
        return 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20';
      case 'suspended':
      case 'offline':
      case 'inactive':
      case 'error':
        return 'bg-destructive/10 text-destructive border-destructive/20';
      case 'pending':
      case 'maintenance':
      case 'on_leave':
        return 'bg-amber-500/10 text-amber-500 border-amber-500/20';
      default:
        return 'bg-secondary text-muted-foreground border-border';
    }
  };

  return (
    <span className={cn("px-3 py-1 text-xs font-bold uppercase tracking-wider rounded-full border", getStyles())}>
      {status.replace('_', ' ')}
    </span>
  );
}
