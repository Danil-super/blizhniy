import assert from 'node:assert/strict';
import test from 'node:test';
import{readFileSync}from'node:fs';import{createRequire}from'node:module';import vm from'node:vm';
const require=createRequire(import.meta.url),ts=require('typescript'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
function load(file,deps){
 const out={};vm.runInNewContext(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports:out,require:name=>Object.hasOwn(deps,name)?deps[name]:require(name)});return out;
}
const action=({mode='header'})=>React.createElement(mode==='logout'?'button':'a',{'data-cabinet-action':mode},mode);
const deps={'@/components/SiteHeader':{SiteHeader:()=>null},'@/components/cabinet/CabinetProfileBar':{CabinetProfileBar:()=>null},'@/components/cabinet/CabinetShellActions':{CabinetShellActions:action}};
test('cabinet navigation starts with create, ends with logout and keeps only one current section',()=>{
 const{Shell,cabinetNav}=load('src/components/DashboardShell.tsx',deps);
 const html=renderToStaticMarkup(React.createElement(Shell,{title:'Кабинет',description:'Описание',eyebrow:'Кабинет',nav:cabinetNav,activeHref:'/cabinet/obyavleniya'},'content'));
 const nav=html.match(/<nav\b[^>]*aria-label="Разделы"[^>]*>([\s\S]*?)<\/nav>/)?.[1];assert.ok(nav);
 assert.doesNotMatch(html,/Обзор|data-cabinet-action="header"/);
 assert.match(nav,/^<a data-cabinet-action="create"/);assert.match(nav,/<button data-cabinet-action="logout">logout<\/button>$/);
 assert.equal(cabinetNav[0].label,'Мои объявления');assert.equal(cabinetNav[0].href,'/cabinet/obyavleniya');
 assert.equal(cabinetNav.at(-1).label,'Ярмарка');assert.equal((html.match(/aria-current="page"/g)??[]).length,1);
 assert.equal((html.match(/data-cabinet-action="create"/g)??[]).length,1);assert.equal((html.match(/data-cabinet-action="logout"/g)??[]).length,1);
});
test('cabinet shell renders the payment notice above navigation and workspace',()=>{
 const {Shell,cabinetNav}=load('src/components/DashboardShell.tsx',deps);
 const notice=React.createElement('h2',{tabIndex:-1},'Размещение выполнено');
 const html=renderToStaticMarkup(React.createElement(Shell,{title:'Кабинет',description:'Описание',eyebrow:'Кабинет',nav:cabinetNav,notice},'Содержимое раздела'));
 assert.match(html,/<h2 tabindex="-1">Размещение выполнено<\/h2><nav\b[^>]*aria-label="Разделы"[^>]*>[\s\S]*?<\/nav>[\s\S]*?Содержимое раздела<\/div>/i);
});
test('payment history is reachable from cabinet navigation and is marked current on its page',()=>{
 const {NavPills,cabinetNav}=load('src/components/DashboardShell.tsx',deps);
 const render=activeHref=>renderToStaticMarkup(React.createElement(NavPills,{items:cabinetNav,activeHref}));
 assert.match(render('/cabinet/obyavleniya'),/<a[^>]*href="\/cabinet\/oplata"[^>]*>(?:(?!<\/a>)[\s\S])*Платежи<\/span><\/a>/);
 assert.match(render('/cabinet/oplata'),/<a[^>]*aria-current="page"[^>]*href="\/cabinet\/oplata"/);
});
test('cabinet lists listings and routes privacy requests through public support',()=>{
 const widget=()=>null;
 const out=load('src/components/cabinet/CabinetPages.tsx',{'@/components/DashboardShell':{Shell:widget,cabinetNav:[]},'@/components/auth/CabinetAuthGate':{},'@/components/listings/CabinetDraftWorkspace':{CabinetDraftWorkspace:widget},'./CabinetPublicationWorkspace':{},'@/components/bookings/BookingsPanel':{},'@/components/payments/PlacementReturnNotice':{PlacementReturnNotice:()=>null},'./CabinetEntryClients':{},'./dashboard-rows':{}});
 assert.equal(out.CabinetPage().type,out.CabinetListingsPage);
 const list=out.CabinetListingsPage();assert.equal(list.props.activeHref,'/cabinet/obyavleniya');
 assert.equal(list.props.children.props.footer,undefined);
 let destination;
 const settings=load('src/app/cabinet/udalit-akkaunt/page.tsx',{'next/navigation':{redirect:path=>{destination=path;}}});
 settings.default();
 assert.equal(destination,'/legal/privacy#obrashcheniya');
 const {LegalDocumentPage}=load('src/components/LegalDocumentPage.tsx',{
  '@/components/SiteHeader':{SiteHeader:widget},'@/components/BrandName':{renderBrandText:text=>text},
  '@/lib/legal-documents':{legalDocuments:{privacy:{title:'Политика',body:[]}},supportEmail:'support@example.invalid'},
 });
 const html=renderToStaticMarkup(React.createElement(LegalDocumentPage,{documentKey:'privacy'}));
 assert.match(html,/<section id="obrashcheniya"[^>]*>[\s\S]*?href="mailto:support@example.invalid"/);
 assert.doesNotMatch(html,/href="\/cabinet\/(?:moi-dannye|udalit-akkaunt)"/);
});

test('old account deletion submission directs to support before accessing the store',async()=>{
 const {POST}=load('src/app/api/account/deletion/[action]/route.ts',{
  '@/lib/production-deletion-runtime':{handleProductionDeletion:()=>assert.fail('Submission must never reach storage')},
  '@/lib/auth-http':{authJson:(data,status)=>Response.json(data,{status})},
 });
 const response=await POST(new Request('https://example.invalid/api/account/deletion/request',{method:'POST'}),{params:Promise.resolve({action:'request'})});
 assert.equal(response.status,410);
 assert.deepEqual(await response.json(),{error:{code:'CONTACT_SUPPORT'},support:'/legal/privacy#obrashcheniya'});
});
