import { getActiveAdMarqueeMessages } from "@/lib/ad-marquee-store";
import type { ReactNode } from "react";
import type { PublicMarquee } from '@/lib/public-service-publications';
import { formatPublicationDateTime } from '@/lib/publication-time';
import { AdMarquee } from './AdMarquee';
import { PublicPublicationTerms } from './PublicPublicationTerms';

export async function HomeHero() {
  const notices: PublicMarquee[] = [];
  const links: ReactNode[] = [];
  const messages = await getActiveAdMarqueeMessages(placement => {
    const {id,text,href,publishedAt,expiresAt,publicationTerms} = placement;
    if (publicationTerms) notices.push(placement);
    if (href) links.push(
      <li key={id} className="min-w-0 max-w-full">
        <a href={href} rel="nofollow noreferrer" className="inline-block min-h-11 max-w-full break-words rounded px-2 py-3 text-sm font-semibold text-blue-800 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700">{text}</a>
      </li>
    );
    return <><span>{text}</span><span className="font-normal text-slate-600"> · Показ с <time dateTime={publishedAt}>{formatPublicationDateTime(publishedAt)}</time> по <time dateTime={expiresAt}>{formatPublicationDateTime(expiresAt)}</time></span></>;
  });

  return <>
    <AdMarquee messages={messages}/>
    {links.length > 0 && <ul aria-label="Ссылки рекламной строки" className="page-container flex flex-wrap gap-x-4 gap-y-1">{links}</ul>}
    {notices.map(({id,text,publicationTerms}) => <PublicPublicationTerms key={id} terms={publicationTerms} title={text}/>)}
  </>;
}
