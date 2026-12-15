import {validPlainText} from './cabinet-field-validation.ts';
import {defaultAdMarqueeMessages,maxActiveAdMarqueePlacements} from './ad-marquee.ts';

export type EditorialMessage={text:string;enabled:boolean};
export type EditorialVersion={revision:number;messages:EditorialMessage[]};
export const initialMarquee:EditorialVersion={revision:0,messages:defaultAdMarqueeMessages.map(text=>({text,enabled:true}))};
export const maxEditorialMessages=20;
export const maxEditorialLength=160;

export function parseEditorialVersion(value:unknown):EditorialVersion{
 if(!value||typeof value!=='object'||Object.keys(value).sort().join()!=='messages,revision')throw Error();
 const {revision,messages}=value as EditorialVersion;
 if(!Number.isSafeInteger(revision)||revision<0||revision>=2147483647||!Array.isArray(messages)||messages.length>maxEditorialMessages)throw Error();
 const unique=new Set<string>();
 const parsed=messages.map(row=>{
  if(!row||typeof row!=='object'||Object.keys(row).sort().join()!=='enabled,text'||typeof row.enabled!=='boolean'||typeof row.text!=='string')throw Error();
  const text=row.text.trim().replace(/ +/g,' '),key=text.toLowerCase();
  if(!validPlainText(row.text)||/[<>]/.test(text)||!/[\p{L}\p{N}]/u.test(text)||text.length>maxEditorialLength||unique.has(key))throw Error();
  unique.add(key);
  return {text,enabled:row.enabled};
 });
 if(parsed.filter(row=>row.enabled).length>maxActiveAdMarqueePlacements)throw Error();
 return {revision,messages:parsed};
}

// Keep paid slots and their ordering. An intentionally empty selection stays empty.
export function editorialSlots(version:EditorialVersion,paid:number){
 if(paid>0)return [];
 return version.messages.filter(row=>row.enabled).map(row=>row.text);
}
