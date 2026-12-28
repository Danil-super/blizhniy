import type {InputHTMLAttributes} from 'react';

// Reject fractional pastes as a whole. Stripping the comma would turn 10,50 into 1050.
export const rubleInput = {
 inputMode:'numeric',pattern:'[0-9]{1,10}',maxLength:10,title:'Укажите целое число рублей.',
 onBeforeInput(event){
  const text=(event.nativeEvent as InputEvent).data;
  if(text&&/\D/.test(text))event.preventDefault();
 },
 onPaste(event){
  const field=event.currentTarget,text=event.clipboardData.getData('text');
  if(!/^\d+$/.test(text)||text.length+field.value.length-((field.selectionEnd??0)-(field.selectionStart??0))>10)event.preventDefault();
 },
 onDrop(event){event.preventDefault();},
 onInput(event){
  const field=event.currentTarget;
  if(/^\d{0,10}$/.test(field.value))field.dataset.rubles=field.value;
  else field.value=field.dataset.rubles??field.defaultValue;
 }
} satisfies InputHTMLAttributes<HTMLInputElement>;

export function rubleValue(value?:string|null){
 return value?.replace(/[.,]0{1,2}$/,'')??'';
}
