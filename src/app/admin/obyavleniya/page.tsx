import { AdminPublicationsTableClient } from "@/components/admin/AdminPublicationsTableClient";
import { AdminShell,AdminWorkspaceShell } from "@/components/admin/AdminShell";
import {PostgresListingModeration} from '@/components/admin/PostgresListingModeration';
import {PostgresListingManagement} from '@/components/admin/PostgresListingManagement';
import {readPostmoderationEnabled} from '@/lib/listing-workflow-config';

export const dynamic = "force-dynamic";

export default function Page() {
  if(readPostmoderationEnabled())return <AdminWorkspaceShell recheckModerator activeHref="/admin/obyavleniya" title="Объявления" description="Опубликованные объявления. Здесь можно проверить карточку и ограничить показ при нарушении."><PostgresListingManagement/></AdminWorkspaceShell>;
  if(process.env.BLIZHNIY_AUTH_MODE&&process.env.BLIZHNIY_AUTH_MODE!=='local')return <AdminWorkspaceShell recheckModerator activeHref="/admin/obyavleniya" title="Объявления на модерации" description="Проверяйте сохранённые объявления, фотографии и контакты. После одобрения автор сможет перейти к оплате."><PostgresListingModeration/></AdminWorkspaceShell>;
  return (
    <AdminShell activeHref="/admin/obyavleniya" title="Объявления" description="Модерация пользовательских объявлений и перевод между статусами публикации.">
      <AdminPublicationsTableClient type="listings" />
    </AdminShell>
  );
}
