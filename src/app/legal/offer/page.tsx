import type { Metadata } from "next";
import { LegalDocumentPage } from "@/components/LegalDocumentPage";

export const metadata: Metadata = {
  title: "Оферта",
  description: "Условия оказания и оплаты услуг размещения на площадке БЛИЖНИЙ.",
  alternates: { canonical: "/legal/offer" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <LegalDocumentPage documentKey="offer" />;
}
