import {ListingDraftInputError} from './listing-draft-contract.ts';
import {validListingText} from './listing-text-input.ts';
import {parseListingFormDraft} from './listing-form-contract.ts';
import {parseListingBookingFormData} from './listing-rental.ts';
import {cities} from './data.ts';
import {readPublicationAddress} from './publication-form-address.ts';
export function readListingFormData(data:FormData,validateText=false){
 const read=(name:string)=>String(data.get(name)??'').trim();
 const location=readPublicationAddress(data),address=location.address??'';
 if(validateText&&(!validListingText('title',read('title'))||!validListingText('description',String(data.get('description')??''))||
  read('locationMode')==='text'&&!validListingText('address',address)))throw new ListingDraftInputError();
 const selectedCity=read('location').split(',')[0].trim(),cityFromAddress=cities.find(city=>{
  const name=city.name.toLocaleLowerCase('ru').replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  return new RegExp(`(^|[^\\p{L}])${name}($|[^\\p{L}])`,'u').test(address.toLocaleLowerCase('ru'));
 })?.name;
 const cityName=(read('locationMode')==='exact'?cityFromAddress||selectedCity:selectedCity||cityFromAddress)||null;
 const rawPrice=read('price').replace(/\s/g,'').replace(',','.');
 const form=parseListingFormDraft({kind:read('kind')||'prodam',title:read('title'),description:String(data.get('description')??''),price:rawPrice||null,
  categorySlug:read('category')||null,subcategoryName:read('subcategoryName')||null,cityName,district:read('district')||null,...location,contactPhone:read('phone')||null,messengerUrl:read('messengerUrl')||null,contactMethod:read('contactMethod')||'phone',photoIds:data.getAll('savedPhotoIds').map(String)},validateText);
 const booking=parseListingBookingFormData(data,form.categorySlug??'',form.kind,{draft:true});
 return parseListingFormDraft({...form,booking:booking?JSON.parse(JSON.stringify(booking)):null});
}
