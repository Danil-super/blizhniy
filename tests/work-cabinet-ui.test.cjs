const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const test=require('node:test');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const ts=require('typescript');
const owner='11111111-1111-4111-8111-111111111111';
const item={id:owner,kind:'vacancy',revision:'2',status:'published',paid:true,title:'Сантехник',updatedAt:'2026-10-21T12:00:00.123456Z',
 amount:'65000.00',organization:'Мастер',city:'Сочи',district:'Центральный',profession:'Сантехник',schedule:'Полный день',workFormat:'На месте',coverPhotoId:null};
function load(file,renewals=false){
 const exports={};
 const code=ts.transpileModule(readFileSync(resolve(__dirname,'../src/components/work/',file+'.tsx'),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},
 }).outputText;
 new Function('require','exports',code)(name=>{
  if(name.endsWith('/ResumePaymentButton'))return {ResumePaymentButton:({kind,paymentId})=>React.createElement('button',{'data-kind':kind,'data-payment':paymentId},'Продолжить оплату')};
  if(name==='next/link')return {__esModule:true,default:({children,...props})=>{delete props.prefetch;return React.createElement('a',props,children);}};
  if(name==='./WorkCabinetPhoto')return {WorkCabinetPhoto:()=>React.createElement('span',{'data-photo-frame':true,className:'aspect-[4/3]'})};
  if(name==='./WorkCabinetCard')return load('WorkCabinetCard');
  if(name.endsWith('/TwoRowCardViewport'))return require('./load-two-row-viewport.cjs')(require('react/jsx-runtime'));
  if(name.endsWith('/ListingBadges'))return load('../listings/ListingBadges');
  if(name.endsWith('/PrivateDraftEditor'))return {draftButton:'min-h-11'};
  if(name.endsWith('/AccountAuthProvider'))return {usePrimaryAccountAuth:()=>({state:'signed-in',userId:owner})};
  if(name.endsWith('/ListingWorkflowProvider'))return {useListingPostmoderation:()=>true,useLocalPaymentSimulation:()=>true,useWorkOwnerActions:()=>false,usePlacementRenewals:()=>renewals};
  if(name==='./WorkOwnerActions')return {WorkOwnerActions:()=>null};
  if(name.endsWith('/local-account'))return {notifyAccountSessionChange(){}};
  if(name.endsWith('/client-work-publications'))return {productionWorkPublications:{}};
  if(name.endsWith('/client-work-cabinet'))return {workCabinet:{}};
  if(name.endsWith('/client-work-owner-actions'))return {workOwnerActions:{}};
  if(name.endsWith('/work-completion-contract'))return require('../src/lib/work-completion-contract.ts');
  if(name.endsWith('/publication-time'))return require('../src/lib/publication-time.ts');
  if(name.endsWith('/work-cabinet-contract'))return {parseWorkCabinetStatus:value=>value};
  if(name==='./WorkPublicationForm')return {WorkPublicationForm:()=>null};
  if(name==='./PrimaryWorkPublicationEditor')return {PrimaryWorkPublicationEditor:()=>null};
  if(name==='./WorkModerationStatus')return {WorkModerationStatus:()=>null};
  return require(name);
 },exports);return exports;
}
test('vacancy cabinet card has compact catalogue hierarchy, employer, salary, location, status and explicit owner actions',()=>{
 const {WorkCabinetCard}=load('WorkCabinetCard');
 const html=renderToStaticMarkup(React.createElement(WorkCabinetCard,{owner,item,onDetails(){},disabled:false}));
 for(const text of ['Сантехник','Мастер','Сочи','Центральный','Полный день','На месте','Опубликовано','Подробнее','Редактировать','Посмотреть'])assert.ok(html.includes(text),text);
 assert.match(html,/65(?:\s|&#x27;|&#xA0;|&#x202F;| | )+000/);
 assert.match(html,/href="\/rabota\/vakansii\/[^"]+\/edit"/);
 assert.match(html,/href="\/vakansiya\//);
 assert.match(html,/data-photo-frame/);
 assert.doesNotMatch(html,/6500000|Обновить список/);
});
test('draft cards never link to a public page and still permit editing',()=>{
 const {WorkCabinetCard}=load('WorkCabinetCard');
 const html=renderToStaticMarkup(React.createElement(WorkCabinetCard,{owner,item:{...item,status:'draft',amount:null},onDetails(){},disabled:false}));
 assert.match(html,/Черновик/);assert.match(html,/По договорённости/);assert.match(html,/Редактировать/);
 assert.doesNotMatch(html,/href="\/vakansiya\/|>Посмотреть</);
});
test('renewal is offered on eligible work cards and hidden after a publication restriction',()=>{
 const {WorkCabinetCard}=load('WorkCabinetCard',true);
 for(const kind of ['vacancy','workRequest']){
  const render=renewalBlocked=>renderToStaticMarkup(React.createElement(WorkCabinetCard,{
   owner,item:{...item,kind,renewalBlocked},onDetails(){},disabled:false,
  }));
  assert.match(render(false),/\/cabinet\/prodlit/);
  const restricted=render(true);
  assert.doesNotMatch(restricted,/\/cabinet\/prodlit/);
  assert.match(restricted,/Сантехник|Редактировать/);
 }
});
test('orders keep edit, preview, renewal, and lifecycle controls behind one closed Actions disclosure',()=>{
 const {WorkCabinetCard}=load('WorkCabinetCard',true);
 const {WorkOwnerActions}=load('WorkOwnerActions');
 const order={...item,kind:'workRequest'};
 const html=renderToStaticMarkup(React.createElement(WorkCabinetCard,{owner,item:order,showDetails:false,onDetails(){},disabled:false,
  ownerActions:React.createElement(WorkOwnerActions,{owner,item:order,onChanged(){}})}));
 const disclosure=html.match(/<details\b([^>]*)>([\s\S]*?)<\/details>/);
 assert.ok(disclosure,'the order has an Actions disclosure');
 const [markup,attributes,menu]=disclosure;
 const outside=html.replace(markup,'');
 assert.doesNotMatch(attributes,/\bopen\b/);
 assert.equal((menu.match(/>Действия<\/summary>/g)??[]).length,1);
 for(const label of ['Редактировать','Посмотреть','Продлить','Снять с публикации','Удалить']){
  assert.ok(menu.includes('>'+label+'<'),label);
  assert.equal(outside.includes('>'+label+'<'),false,label);
 }
});
test('work cabinet list is bounded, keyboard-scrollable and uses compact multi-column cards',()=>{
 const {WorkCabinetList}=load('WorkPublicationsPanel');
 const html=renderToStaticMarkup(React.createElement(WorkCabinetList,{owner,page:{items:[item],nextCursor:null},disabled:false,onDetails(){}}));
 assert.match(html,/role="region"[^>]*aria-label="Список вакансий"[^>]*tabIndex="0"/i);
 assert.match(html,/max-h-\[[^\]]+\].*overflow-y-auto/);
 assert.match(html,/sm:grid-cols-2/);assert.match(html,/xl:grid-cols-4/);
});
test('successful initial work cabinet does not show a redundant Refresh button',()=>{
 const {WorkPublicationsPanel}=load('WorkPublicationsPanel');
 const html=renderToStaticMarkup(React.createElement(WorkPublicationsPanel,{kind:'vacancy'}));
 assert.match(html,/Создать вакансию/);assert.doesNotMatch(html,/Обновить список|Повторить загрузку/);
});
test('pending orders reopen only their own checkout, failed orders allow correction and removal',()=>{
 const {WorkCabinetCard}=load('WorkCabinetCard');
 const render=(paymentStatus,paymentId)=>renderToStaticMarkup(React.createElement(WorkCabinetCard,{
  owner,item:{...item,kind:'workRequest',status:'pending_payment',paid:false,paymentId,paymentStatus},
  disabled:false,showDetails:false,onEdit(){},ownerActions:'Удалить'
 }));
 const original='22222222-2222-4222-8222-222222222222';
 const pending=render('pending',original);
 assert.ok(pending.includes('data-kind="workRequest" data-payment="'+original+'"'));assert.doesNotMatch(pending,/\/oplata\//);
 assert.match(pending,/Продолжить оплату/);
 assert.doesNotMatch(pending,/Редактировать|Удалить|Отменить подготовку|\/edit/);
 assert.match(render('created',original),/Отменить подготовку оплаты/);
 const failed=render('failed',null);
 assert.match(failed,/Изменить и оплатить/);
 assert.match(failed,/Удалить/);
 assert.doesNotMatch(failed,/\/oplata\/|\/edit/);
});
test('work placement deadline survives withdrawal and renders in Moscow time without renewals',()=>{
 const {WorkCabinetCard}=load('WorkCabinetCard');
 const expiresAt='2027-01-03T22:17:00.000000Z';
 for(const kind of ['workRequest','vacancy']){
  const render=changes=>renderToStaticMarkup(React.createElement(WorkCabinetCard,{owner,item:{...item,kind,...changes},onDetails(){},disabled:false}));
  for(const status of ['published','archived']){
   const html=render({status,expiresAt});
   assert.match(html,/Окончание размещения/);
   assert.match(html,/4 января 2027.*01:17/);
   assert.doesNotMatch(html,/Продлить/);
  }
  assert.doesNotMatch(render({status:'draft',paid:false}),/<time/);
  if(kind==='workRequest')assert.doesNotMatch(render({status:'assigned',expiresAt}),/<time/);
 }
});
