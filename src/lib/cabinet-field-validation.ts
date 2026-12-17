/** Shared UX/schema predicates, not a replacement for SQL parameters or output escaping. */
export function validPlainText(value:string,multiline=false):boolean {
 const controls=multiline?/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/:/[\u0000-\u001f\u007f-\u009f]/;
 return value.isWellFormed()&&!controls.test(value)&&!/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(value)&&
  !/<\s*(?:\/?[a-z][^<>]*|![^<>]*|\?[^<>]*)>/i.test(value);
}
const publicationTitle = /^[\p{L}\p{M}\p{N}\p{Zs}.,:;!?\/№#%&@+×·()'"«»‹›’„“”₽\-–—]+$/u;
const publicationAddress = /^[\p{L}\p{M}\p{N}\p{Zs}.,:\/№#()'"«»’\-–—]+$/u;

// Some invisible fillers are Unicode letters. A combining mark alone is not a name.
const visibleLetter = /(?!\p{Default_Ignorable_Code_Point})\p{L}/u;
const visibleLetterOrNumber = new RegExp(visibleLetter.source + "|\\p{N}", "u");

export const VACANCY_DISTRICT_MAX_LENGTH = 160;
export function filterVacancyDistrict(value:string):string {
 return value.replace(/[^\p{L}\p{M}\p{N}\p{Zs}.,\/№()'’\-–—]/gu,'');
}
export function validVacancyDistrict(value:string):boolean {
 return !value.trim() || (value.length<=VACANCY_DISTRICT_MAX_LENGTH && visibleLetterOrNumber.test(value) && filterVacancyDistrict(value)===value);
}

// Empty drafts are allowed. A nonempty description must contain a visible character.
export function validDescriptionContent(value:string):boolean {
 return !value.trim() || /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{M}\p{Cf}\u2800]/u.test(value);
}

export function validPublicationLabel(field: "title" | "address", value: string): boolean {
 const text = value.trim();
 return validPlainText(value) && (!text || visibleLetterOrNumber.test(text) &&
  (field === "title" ? publicationTitle : publicationAddress).test(text));
}
const organizationCharacters = /[^\p{L}\p{M}\p{N}\p{Zs}.,:&+\/№()'"«»‹›’„“”\-–—]/gu;
export function filterOrganizationName(value:string):string {
 return value.replace(organizationCharacters,'');
}
export function validOrganizationName(value:string):boolean {
 return value.trim().length>=2 && value.length<=120 && visibleLetterOrNumber.test(value) &&
  validPlainText(value) && filterOrganizationName(value)===value;
}
export function organizationIdentifiersMatch(inn:string,registration:string):boolean {
 return !inn || !registration || inn.length===10&&registration.length===13 || inn.length===12&&registration.length===15;
}
export const personNamePattern=visibleLetter.source+"[\\p{L}\\p{M} .'’\\-–]{1,119}";
export function validPersonName(value:string):boolean {
 return value.length>=2&&value.length<=120&&new RegExp(`^(?:${personNamePattern})$`,'u').test(value)&&validPlainText(value);
}
export const PROFILE_NAME_MAX_LENGTH=120;
export const PROFILE_NAME_ISSUE=`Введите имя буквами, до ${PROFILE_NAME_MAX_LENGTH} знаков. Допустимы пробелы, точка, дефис и апостроф.`;
const profileNameCore=visibleLetter.source+"|"+personNamePattern;
export const profileNamePattern=`\\s*(?:${profileNameCore})\\s*`;
const profileNameRegex=new RegExp(`^(?:${profileNameCore})$`,'u');

export function validProfileName(value:unknown):value is string {
 return typeof value==='string'&&value.length<=PROFILE_NAME_MAX_LENGTH&&profileNameRegex.test(value)&&validPlainText(value);
}

export function normalizeProfileName(value:unknown):string|null {
 if(typeof value!=='string'||value.length>PROFILE_NAME_MAX_LENGTH||!validPlainText(value))return null;
 const name=value.trim();
 return validProfileName(name)?name:null;
}

// Older snapshots must remain readable so owners can correct them on the next save.
export function validPhone(value:string,mode:'input'|'stored'='input'):boolean {
 if(!value)return true;
 if(!/^\+?[\d ().-]{1,40}$/.test(value))return false;
 const digits=value.replace(/\D/g,'');
 if(mode==='input'){
  if(!/^[^()]*(?:\(\d+\)[^()]*)?$/.test(value))return false;
  if(value.startsWith('+'))return value.startsWith('+7')&&digits.length===11;
 }
 return digits.length===10||digits.length===11&&/^[78]/.test(digits);
}
export function validEmail(value:string,mode:'input'|'stored'='input'):boolean {
 if(!value)return true;
 if(value.length>254||!validPlainText(value)||!/^[^\s@<>"(),;:\\]+@[^\s@<>"(),;:\\]+\.[^\s@<>"(),;:\\]+$/.test(value))return false;
 if(mode==='stored')return true;
 const [local,domain]=value.split('@');
 if(local.length>64||local.startsWith('.')||local.endsWith('.')||local.includes('..')||/[\p{Cf}\[\]]/u.test(local))return false;
 return domain.split('.').every(label=>label.length<=63&&/^[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}-]*[\p{L}\p{N}\p{M}])?$/u.test(label));
}
export function validWebUrl(value:string):boolean {
 if(!value)return true;
 if(!validPlainText(value)||/[\s<>\\]/.test(value)||!/^https?:\/\//i.test(value))return false;
 try{const url=new URL(value);return ['https:','http:'].includes(url.protocol)&&!!url.hostname&&!url.username&&!url.password;}catch{return false;}
}
/** Report, do not silently rewrite arbitrary strings into different amounts. */
export function validMoneyInput(value:string):boolean {
 return !value||/^(0|[1-9]\d{0,9})(?:[.,]\d{1,2})?$/.test(value);
}

const checksum=(value:string,weights:number[])=>weights.reduce((sum,weight,index)=>sum+weight*Number(value[index]),0)%11%10;
export function validInn(value:string,length=value.length):boolean {
 if((length!==10&&length!==12)||value.length!==length||!/^\d+$/.test(value)||/^0+$/.test(value))return false;
 return length===10?checksum(value,[2,4,10,3,5,9,4,6,8])===Number(value[9]):
  checksum(value,[7,2,4,10,3,5,9,4,6,8])===Number(value[10])&&checksum(value,[3,7,2,4,10,3,5,9,4,6,8])===Number(value[11]);
}

export function validRegistrationNumber(value:string,length=value.length):boolean {
 return (length===13||length===15)&&value.length===length&&/^\d+$/.test(value)&&!/^0+$/.test(value)&&
  Number(BigInt(value.slice(0,-1))%BigInt(length===13?11:13)%BigInt(10))===Number(value.at(-1));
}
