import type { Metadata } from "next";
import { LegalDocumentPage } from "@/components/LegalDocumentPage";

export const metadata: Metadata = {
  title: "Пользовательское соглашение",
  description: "Правила использования БЛИЖНИЙ, размещения материалов и взаимодействия пользователей на площадке.",
  alternates: { canonical: "/legal/agreement" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <LegalDocumentPage documentKey="agreement" />;
}
