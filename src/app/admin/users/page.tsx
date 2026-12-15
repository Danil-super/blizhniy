import { AdminShell, AdminWorkspaceShell } from "@/components/admin/AdminShell";
import { AdminAuthGate } from "@/components/auth/AdminAuthGate";
import { AdminAccountExportApproval } from "@/components/admin/AdminAccountExportApproval";
import { AdminUsersClient } from "@/components/admin/AdminUsersClient";
import {hostedAdminPasskeysEnabled,readUserAccessOperatorConfig} from '@/lib/hosted-user-access-config';
import { approvedAccountExportEnabled } from '@/lib/production-account-export-trial';

export const dynamic = 'force-dynamic';

export default function Page() {
  const passkeys = hostedAdminPasskeysEnabled();
  const Shell = process.env.BLIZHNIY_AUTH_MODE === 'postgres' ? AdminWorkspaceShell : AdminShell;
  return (
    <Shell activeHref="/admin/users" title="Пользователи" description="Учётные записи, контакты и управление доступом.">
      {approvedAccountExportEnabled() && passkeys && <AdminAuthGate><AdminAccountExportApproval /></AdminAuthGate>}
      <AdminUsersClient accessManagement={readUserAccessOperatorConfig()!==null} passkeyEnrollment={passkeys}/>
    </Shell>
  );
}
