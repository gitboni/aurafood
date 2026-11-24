import { AppShell } from "@/components/app-shell";

export default function TenantAdminLayout({ children }: { children: React.ReactNode }) {
  return <AppShell variant="admin">{children}</AppShell>;
}
