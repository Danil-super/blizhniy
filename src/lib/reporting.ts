export const flows={
 register:'Регистрация',login:'Вход',listing:'Объявления',vacancy:'Вакансии',workRequest:'Заказы',
 specialist:'Анкеты',application:'Отклики',renewal:'Продления',
};
export type Flow=keyof typeof flows;
const placement=['open','started','submit','redirect','paid','done','invalid','error'];
export const funnelSteps:Record<Flow,string[]>={
 register:['open','started','submit','accepted','done','invalid','error'],
 login:['open','started','submit','done','invalid','error'],
 listing:placement,vacancy:placement,workRequest:placement,specialist:placement,application:placement,
 renewal:['open','submit','redirect','paid','done','error'],
};
export function parseStep(input:unknown){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2)return null;
 const {flow,step}=input as Record<string,unknown>;
 if(typeof flow!=='string'||!Object.hasOwn(flows,flow)||typeof step!=='string'||!funnelSteps[flow as Flow].includes(step))return null;
 return {flow:flow as Flow,step};
}
export function reportRange(days:1|7|30,now=new Date()){
 const end=now.getTime()+3*3600000;
 const day=(offset:number)=>new Date(end-offset*86400000).toISOString().slice(0,10);
 return {from:day(days-1),to:day(0)};
}
export type Range=ReturnType<typeof reportRange>;
function date(value:unknown):value is string{
 return typeof value==='string'&&/^20\d\d-\d\d-\d\d$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
}
export function parseReportRange(raw:unknown,now=new Date()){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==2)return null;
 const {from,to}=raw as Record<string,unknown>;
 if(!date(from)||!date(to)||from>to||to>reportRange(1,now).to||Date.parse(to)-Date.parse(from)>365*86400000)return null;
 return {from,to};
}
export type Finance={prepared:number;pending:number;failed:number;paid:number;gross:number;refunds:number;returned:number;average:number|null;samples:number;blocked:number};
export type Ranking={label:string;views:number}[];
export type Statistics={
 checkout?:Partial<Record<'test'|'live',Partial<Record<Flow,{created?:number;paid?:number;done?:number}>>>>;
 users:number;confirmed:number;responses:number;completed:number;serverErrors:number;since:string;
 publications:Partial<Record<Flow|"fair"|"marquee",number>>;cities:Ranking;categories:Ranking;
 finance:Record<'test'|'live',Finance>;journeys:Partial<Record<Flow,Record<string,number>>>;
};

export const stepLabels:Record<string,string>={open:'Открыли форму',started:'Начали заполнять',submit:'Нажали отправку',accepted:'Запросили письмо',redirect:'Перешли в ЮKassa',paid:'Получили подтверждение оплаты',done:'Завершили',invalid:'Ошибка заполнения',error:'Ошибка при отправке'};
export const resultLabels:Record<Flow,string>={register:'Подтвердили почту',login:'Вошли',application:'Отклик доставлен',renewal:'Срок продлён',listing:'Объявление размещено',workRequest:'Заказ размещён',vacancy:'Вакансия размещена',specialist:'Анкета размещена'};
