import {notFound} from 'next/navigation';
import {AdminWorkspaceShell} from '@/components/admin/AdminShell';
import {PlatformStatistics} from '@/components/admin/PlatformStatistics';

export const dynamic='force-dynamic';

export default function Page(){
 if(process.env.BLIZHNIY_REPORTING!=='enabled')notFound();
 return <AdminWorkspaceShell activeHref="/admin/statistics" title="Статистика" description="Активность на сайте и результаты оплат. Даты по московскому времени.">
  <PlatformStatistics/>
 </AdminWorkspaceShell>;
}
