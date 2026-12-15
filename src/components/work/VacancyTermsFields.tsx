"use client";
import {PlacementSelect} from '@/components/DropdownSelect';
import {WorkAmountField} from './WorkAmountField';
const schedules=['5/2','2/2','Сменный график','Гибкий график','По договорённости'];
const formats=['На месте','Удалённо','Гибридный','Разъездная работа'];

export function VacancyTermsFields({salary,schedule,workFormat}:{salary?:string|null;schedule?:string|null;workFormat?:string|null}){
 return <div className="grid min-w-0 items-start gap-4 lg:grid-cols-3" data-vacancy-terms>
  <WorkAmountField kind="vacancy" value={salary}/>
  <PlacementSelect name="schedule" label="График" placeholder="Выберите график" values={schedules} defaultValue={schedule}/>
  <PlacementSelect name="workFormat" label="Формат работы" placeholder="Выберите формат" values={formats} defaultValue={workFormat}/>
 </div>;
}
