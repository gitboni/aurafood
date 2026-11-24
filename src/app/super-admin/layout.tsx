import { redirect } from "next/navigation";
import { requireSuperAdmin } from "@/lib/tenant-server";
import { AppShell } from "@/components/app-shell";

export default async function SuperAdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const auth = await requireSuperAdmin();
  if (!auth) redirect("/");

  return (
    <AppShell variant="super">
      <main className="flex-1">{children}</main>
    </AppShell>
  );
}
