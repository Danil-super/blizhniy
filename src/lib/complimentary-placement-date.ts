/** The chosen calendar day remains available through its end in Moscow. */
export function complimentaryPlacementEnd(day: unknown): string | null {
 if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||day.startsWith('0000'))return null;
 const utc=new Date(day+'T00:00:00Z');
 if(!Number.isFinite(utc.getTime())||utc.toISOString().slice(0,10)!==day)return null;
 return new Date(day+'T23:59:59.999+03:00').toISOString();
}
