import { notFound, redirect } from "next/navigation";
import { PrivateDraftsPage } from "@/components/listings/PrivateDraftsPage";
import { readPostmoderationEnabled } from "@/lib/listing-workflow-config";

export const dynamic = "force-dynamic";
export const metadata = { title: "Черновики объявлений", robots: { index: false, follow: false } };
export default function Page() {
  if (process.env.BLIZHNIY_AUTH_MODE !== "postgres") notFound();
  if (readPostmoderationEnabled()) redirect("/cabinet/obyavleniya");
  return <PrivateDraftsPage />;
}
