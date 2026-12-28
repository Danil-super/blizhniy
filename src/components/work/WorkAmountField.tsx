"use client";
import {rubleInput,rubleValue} from '../ruble-input';
export function WorkAmountField({kind,value}:{kind:'vacancy'|'workRequest';value:string|null|undefined}){
 return <label className="grid min-w-0 gap-2 text-sm font-bold text-slate-700">{kind==='vacancy'?'Оплата':'Стоимость работ'}
  <span className="relative block"><input name={kind==='vacancy'?'salary':'budget'} {...rubleInput} defaultValue={rubleValue(value)} placeholder="5000"
   onInput={event=>{rubleInput.onInput(event);const input=event.currentTarget;
    input.setCustomValidity(input.value&&Number(input.value)<=0?'Сумма должна быть больше нуля.':'');}}
   className="min-h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white py-2 pl-3 pr-9 text-base font-normal"/>
   <span className="pointer-events-none absolute inset-y-0 right-3 inline-flex items-center font-normal" aria-hidden="true">₽</span></span>
  <span className="text-xs font-normal text-slate-600">Если сумма не определена, оставьте поле пустым.</span>
 </label>;
}
