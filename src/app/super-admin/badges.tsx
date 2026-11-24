// Badges presentacionales reutilizables — sin lógica server, sin "use client"
// (RSC los puede renderizar y un client component también los puede importar).

export function PlanBadge({ plan }: { plan: string }) {
  const styles: Record<string, string> = {
    trial:
      "bg-warning/10 text-warning dark:bg-warning/40 dark:text-warning",
    free: "bg-muted text-muted-foreground",
    pro: "bg-primary/10 text-primary",
    enterprise:
      "bg-primary/10 text-primary dark:bg-primary/40 dark:text-primary",
  };
  return (
    <span
      className={`text-[11px] px-1.5 py-0.5 rounded font-medium uppercase tracking-wide ${
        styles[plan] ?? "bg-muted text-muted-foreground"
      }`}
    >
      {plan}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    active:
      "bg-success/10 text-success dark:bg-success/40 dark:text-success",
    past_due:
      "bg-warning/10 text-warning dark:bg-warning/40 dark:text-warning",
    suspended:
      "bg-destructive/10 text-destructive dark:bg-destructive/40 dark:text-destructive",
    cancelled: "bg-muted text-muted-foreground",
  };
  return (
    <span
      className={`text-[11px] px-1.5 py-0.5 rounded font-medium ${
        styles[status] ?? "bg-muted text-muted-foreground"
      }`}
    >
      {status}
    </span>
  );
}
