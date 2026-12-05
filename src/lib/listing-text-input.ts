type ListingTextField = 'title' | 'description' | 'address';

const allowed = {
 title: /[^\p{L}\p{M}\p{N}\p{Zs}.,:!?\/№%+×·()'"«»‹›’„“”₽\-–—]/gu,
 description: /[^\p{L}\p{M}\p{N}\p{Zs}\t\r\n.,:;!?\/№%+×·•()'"«»‹›’„“”₽\-–—]/gu,
 address: /[^\p{L}\p{M}\p{N}\p{Zs}.,:\/№#()'"«»’\-–—]/gu,
};

export function filterListingText(field:ListingTextField,value:string):string {
 const filtered=value.replace(allowed[field],'').replace(/([\p{N}]\p{Zs}*)?%+/gu,(_match,number:string|undefined)=>number?`${number}%`:'');
 return filtered.trim()&&!/[\p{L}\p{N}]/u.test(filtered)?'':filtered;
}

export function validListingText(field:ListingTextField,value:string):boolean {
 return filterListingText(field,value)===value;
}
