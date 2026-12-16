import {ListingDraftInputError} from './listing-draft-contract.ts';

export const cabinetViewsHeader = 'X-Blizhniy-Owner-Views';

export function viewCountKeys(value: unknown) {
 return value && typeof value === 'object' && Object.hasOwn(value, 'viewCount') ? ['viewCount'] : [];
}

export function ownerViews(row: Record<string, unknown>) {
 if (!Object.hasOwn(row, 'viewCount')) return {};
 const count = row.viewCount;
 if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new ListingDraftInputError();
 return {viewCount: count};
}

export type CabinetPublicationFolder = 'active' | 'archive';
export const cabinetPublicationFolderHeader = 'X-Blizhniy-Cabinet-Folder';

export function parseCabinetPublicationFolder(value: string | null): CabinetPublicationFolder | undefined {
 if (value === null) return undefined;
 if (value === 'active' || value === 'archive') return value;
 throw new ListingDraftInputError();
}

const refreshHeader = 'X-Blizhniy-Cabinet-Refresh-Ms';

// The server decides expiry. A relative delay works even if the device clock is wrong.
export function cabinetExpiryHeaders(deadline?:number):Record<string,string>{
 if(!deadline||!Number.isSafeInteger(deadline))return {};
 return {[refreshHeader]:String(Math.max(1000,deadline-Date.now()))};
}

export type CabinetReadOptions = {signal?:AbortSignal;folder?:CabinetPublicationFolder;onExpiry?:()=>void};

// A list can span several pages. Only its earliest timer should cause a new read.
const timers = new WeakMap<AbortSignal,{deadline:number;cancel:()=>void}>();
export function scheduleCabinetRead(headers:Headers,{signal,onExpiry}:CabinetReadOptions){
 if(!signal||signal.aborted||!onExpiry)return;
 const now=Date.now(),delay=Number(headers.get(refreshHeader));
 if(!Number.isSafeInteger(delay)||delay<1000||delay>Number.MAX_SAFE_INTEGER-now)return;
 const deadline=now+delay,previous=timers.get(signal);
 if(previous&&previous.deadline<=deadline)return;
 previous?.cancel();
 let timer:ReturnType<typeof setTimeout>;
 const cancel=()=>{
  clearTimeout(timer);
  timers.delete(signal);
  signal.removeEventListener('abort',cancel);
 };
 const schedule=(remaining:number)=>{
  // A 30-day placement exceeds the browser's signed 32-bit timeout range.
  const part=Math.min(remaining,2147483647);
  timer=setTimeout(()=>{
   if(signal.aborted)return;
   if(remaining>part&&Date.now()<deadline){schedule(Math.min(remaining-part,deadline-Date.now()));return;}
   cancel();onExpiry();
  },part);
 };
 timers.set(signal,{deadline,cancel});
 signal.addEventListener('abort',cancel,{once:true});
 schedule(delay);
}
