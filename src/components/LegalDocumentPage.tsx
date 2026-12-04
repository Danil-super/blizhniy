import { SiteHeader } from "@/components/SiteHeader";
import { renderBrandText } from "@/components/BrandName";
import { legalDocuments, supportEmail, type LegalDocumentKey } from "@/lib/legal-documents";

function isSectionHeading(value: string) {
  return /^\d+\.\s+\S/.test(value);
}

export function LegalDocumentPage({ documentKey }: { documentKey: LegalDocumentKey }) {
  const document = legalDocuments[documentKey];

  return (
    <>
      <SiteHeader />
      <main className="page-container py-8 sm:py-10">
        <article className="mx-auto max-w-4xl rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 lg:p-8">
          <p className="text-sm font-bold uppercase tracking-wide text-green-700">Юридические документы</p>
          <h1 className="mt-3 text-xl font-bold leading-tight text-[#060b27] sm:text-3xl">{renderBrandText(document.title)}</h1>
          {document.edition ? <p className="mt-3 inline-flex rounded-full bg-blue-50 px-3 py-1 text-sm font-bold text-[#075da8]">{document.edition}</p> : null}
          <div className="mt-7 space-y-4 text-base leading-7 text-slate-700">
            {document.body.map((paragraph, index) =>
              isSectionHeading(paragraph) ? (
                <h2 key={`${paragraph}-${index}`} id={documentKey==='privacy'&&paragraph.startsWith('8. Cookies')?'cookies':undefined} className="scroll-mt-24 pt-4 text-xl font-bold leading-snug text-[#060b27]">
                  {renderBrandText(paragraph)}
                </h2>
              ) : (
                <p key={`${paragraph}-${index}`} className="min-w-0 [overflow-wrap:anywhere]">
                  {renderBrandText(paragraph)}
                </p>
              ),
            )}
          </div>
          {documentKey === "privacy" ? (
            <section id="obrashcheniya" className="mt-8 scroll-mt-24 border-t border-slate-200 pt-5">
              <h2 className="text-xl font-bold text-[#060b27]">Обращения по персональным данным</h2>
              <p className="mt-2 text-slate-700">Если вы хотите получить свои персональные данные или удалить аккаунт, напишите в поддержку.</p>
              <a href={`mailto:${supportEmail}`} className="mt-2 inline-flex min-h-11 items-center font-semibold text-[#0875d1] underline">
                {supportEmail}
              </a>
            </section>
          ) : null}
        </article>
      </main>
    </>
  );
}
