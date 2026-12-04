import { Card, CardContent } from "@/components/ui/card";

export function StatCard({ title, value, icon: Icon, trend, prefix = "" }: any) {
  return (
    <Card className="bg-card border-border shadow-md hover:shadow-lg hover:border-primary/30 transition-all duration-300 overflow-hidden relative group">
      <div className="absolute top-0 right-0 p-4 opacity-10 group-hover:opacity-20 transition-opacity">
        <Icon className="w-24 h-24 text-primary transform translate-x-4 -translate-y-4" />
      </div>
      <CardContent className="p-6 relative z-10">
        <div className="flex items-center justify-between">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-primary/20 to-accent/10 flex items-center justify-center text-primary border border-primary/20 shadow-inner">
            <Icon className="w-6 h-6" />
          </div>
          {trend && (
            <span className={`text-sm font-bold ${trend > 0 ? 'text-emerald-500' : 'text-destructive'} bg-secondary px-2.5 py-1 rounded-full`}>
              {trend > 0 ? '+' : ''}{trend}%
            </span>
          )}
        </div>
        <div className="mt-5">
          <p className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">{title}</p>
          <h3 className="text-3xl font-display font-bold mt-1 text-foreground">
            {prefix}{value}
          </h3>
        </div>
      </CardContent>
    </Card>
  );
}
