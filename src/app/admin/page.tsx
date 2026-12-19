import { AdminDashboard } from "@/components/admin/AdminDashboard";
import { getAdminCredentials, isAdminAuthenticated } from "@/lib/analytics/auth";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const authed = await isAdminAuthenticated();
  const creds = getAdminCredentials();

  return (
    <AdminDashboard
      initialAuthed={authed}
      usingDevFallback={creds.usingDevFallback}
      defaultUsername={creds.username}
    />
  );
}
