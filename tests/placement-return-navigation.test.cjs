const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
const owner='10000000-0000-4000-8000-000000000001',payment='20000000-0000-4000-8000-000000000002';
const jsx=(type,props,key)=>({type,props:props||{},key}),walk=n=>Array.isArray(n)?n.flatMap(walk):!n||typeof n!=='object'?[]:[n,...walk(n.props.children)];
const text=n=>Array.isArray(n)?n.map(text).join(''):n==null||typeof n==='boolean'?'':typeof n==='object'?text(n.props.children):String(n);
function mount(options={},onTimer=()=>{}){
 const instances=new Map(),effects=[],timers=new Map(),reads=[],navigation=[];let current,dirty=false,tree,timerId=0;
 let auth={state:'signed-in',userId:owner},result={order:{id:payment,status:'succeeded'},fulfillment:null},readOverride=null;
 const router={replace:href=>navigation.push(href)},receipts=[];
 const rememberReceipt=receipt=>receipts.push(receipt);
 const react={useState(initial){const i=current,n=i.cursor++;if(!Object.hasOwn(i.values,n))i.values[n]=typeof initial==='function'?initial():initial;return[i.values[n],v=>{const value=typeof v==='function'?v(i.values[n]):v;if(!Object.is(value,i.values[n])){i.values[n]=value;dirty=true;}}];},
  useRef(initial){const i=current,n=i.cursor++;return i.values[n]??={current:initial};},
  useEffect(work,deps){const i=current,n=i.cursor++,old=i.values[n];if(!old||deps.some((v,j)=>!Object.is(v,old.deps[j]))){i.values[n]={deps};effects.push(()=>{old?.cleanup?.();i.values[n].cleanup=work();});}}};
 const read=async(...args)=>{reads.push(args);await Promise.resolve();return readOverride?readOverride(...args):structuredClone(result);};
 const exports={};new Function('require','exports','setTimeout','clearTimeout',ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/components/payments/PrimaryPaymentReturnClient.tsx'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText)(name=>{
  if(name==='react')return react;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
  if(name==='@/lib/schedule-payment-read'){
   const scheduler={};
   const source=fs.readFileSync(path.join(__dirname,'../src/lib/schedule-payment-read.ts'),'utf8');
   new Function('exports','setTimeout','clearTimeout',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(
    scheduler,(callback,ms)=>{timers.set(++timerId,()=>{onTimer(ms);callback();});return timerId;},id=>timers.delete(id));
   return scheduler;
  }
  if(name==='next/navigation')return{useRouter:()=>router};if(name==='next/link')return{__esModule:true,default:props=>jsx('a',props)};
  if(name==='@/components/auth/AccountAuthProvider')return{usePrimaryAccountAuth:()=>auth};
  if(name==='@/lib/client-listing-payment')return{listingPayment:{read},ListingPaymentClientError:class extends Error{}};
  if(name==='@/lib/client-specialist-payment')return{specialistPaymentStatus:{read}};
  if(name==='@/lib/client-vacancy-payment')return{vacancyPaymentStatus:{read},workRequestPaymentStatus:{read}};
  if(name==='@/components/listings/ListingWorkflowProvider')return{useLocalPaymentSimulation:()=>options.localSimulation===true};
  if(name==='@/lib/local-account')return{notifyAccountSessionChange(){}};
  if(name==='./ListingPaymentStatus')return{ListingPaymentStatus:({snapshot})=>jsx('h2',{children:snapshot.order.status})};
  if(name==='./PlacementReturnNotice')return{usePlacementReturnNotice:()=>({rememberReceipt})};
  if(name==='./TestPaymentLaunch'||name==='./CheckoutCancellation'||name==='@/components/phone/PhonePaymentNotice')return new Proxy({},{get:()=>()=>null});
  throw Error('Unapproved return dependency '+name);
 },exports,(callback,ms)=>{timers.set(++timerId,()=>{onTimer(ms);callback();});return timerId;},id=>timers.delete(id));
 function expand(node,location,used){if(Array.isArray(node))return node.map((v,i)=>expand(v,location+':'+i,used));if(!node||typeof node!=='object')return node;
  if(typeof node.type==='function'){location+=':'+String(node.key??'');used.add(location);const i=instances.get(location)||{values:[],cursor:0};instances.set(location,i);i.cursor=0;const old=current;current=i;const child=node.type(node.props);current=old;return expand(child,location+':render',used);}
  return{...node,props:{...node.props,children:expand(node.props.children,location+':children',used)}};}
 function render(){dirty=false;const used=new Set();tree=expand(jsx(exports.PrimaryPaymentReturnClient,{paymentId:payment,testCheckout:true,...options}),'root',used);for(const [key,i] of instances)if(!used.has(key)){for(const v of i.values)v?.cleanup?.();instances.delete(key);}while(effects.length)effects.shift()();}
 async function settle(){for(let i=0;i<12;i++){await new Promise(resolve=>setImmediate(resolve));if(dirty)render();}}
 render();return{navigation,receipts,reads,settle,setResult:v=>result=v,setRead:v=>readOverride=v,setAuth:v=>{auth=v;render();},
  buttons:()=>walk(tree).filter(n=>n.type==='button').map(text),
  async click(label){const control=walk(tree).find(n=>n.type==='button'&&text(n)===label);assert.ok(control);control.props.onClick();if(dirty)render();await settle();},links:()=>walk(tree).filter(n=>n.type==='a'),
  async tick(){assert.ok(timers.size,'Expected one automatic action');const [id,fn]=timers.entries().next().value;timers.delete(id);fn();if(dirty)render();await settle();},
  stop(){for(const i of instances.values())for(const v of i.values)v?.cleanup?.();},get timerCount(){return timers.size;}};
}
function followCabinet(h,destination,label='Перейти в личный кабинет'){
 const links=h.links().filter(link=>link.props.href===destination&&text(link)===label);
 assert.equal(links.length,1);
 let replaced=false;
 links[0].props.onNavigate({preventDefault:()=>{replaced=true;}});
 assert.equal(replaced,label==='Перейти в личный кабинет');
 assert.deepEqual(h.navigation,replaced?[destination]:[]);
}
for(const [options,destination] of [[{},'/cabinet/obyavleniya'],[{vacancy:true},'/cabinet/vakansii'],[{workRequest:true},'/cabinet/zakazy'],[{specialist:true},'/cabinet/specialist']])test('verified success preserves the receipt on an explicit visit to '+destination,async()=>{
 const h=mount(options);await h.settle();assert.deepEqual(h.buttons(),[]);assert.deepEqual(h.navigation,[]);
 assert.equal(h.reads.length,1);assert.equal(h.timerCount,0);assert.deepEqual(h.receipts,[]);
 followCabinet(h,destination);h.stop();
 assert.deepEqual(h.receipts,[{owner,cabinet:destination,result:'verified-test'}]);
});
test('pending orders poll only the same owner order and stop after ten automatic checks',async()=>{
 const h=mount();h.setResult({order:{id:payment,status:'pending'},fulfillment:null});await h.settle();
 for(let i=0;i<10;i++)await h.tick();assert.equal(h.reads.length,11);assert.equal(h.timerCount,0);assert.deepEqual(h.navigation,[]);
 for(const [id,target] of h.reads)assert.deepEqual([id,target],[owner,payment]);h.stop();
});
test('live succeeded without fulfillment cannot trigger success navigation',async()=>{
 const h=mount({testCheckout:false});await h.settle();await h.tick();assert.deepEqual(h.navigation,[]);
 h.setResult({order:{id:payment,status:'succeeded'},fulfillment:{publishedAt:'2026-11-16T12:00:00Z'}});await h.tick();
 assert.equal(h.timerCount,0);assert.deepEqual(h.navigation,[]);followCabinet(h,'/cabinet/obyavleniya');h.stop();
 assert.deepEqual(h.receipts,[{owner,cabinet:'/cabinet/obyavleniya',result:'fulfilled'}]);
});
for(const state of ['failed','refunded'])test(state+' is not an automatic success',async()=>{
 const h=mount();h.setResult({order:{id:payment,status:state},fulfillment:null});await h.settle();assert.equal(h.timerCount,0);assert.deepEqual(h.navigation,[]);h.stop();
});
test('strict revalidation hides the completion action; a failed fresh check cannot reuse an old success',async()=>{
 const h=mount();await h.settle();assert.ok(h.links().some(link=>text(link)==='Перейти в личный кабинет'));
 h.setAuth({state:'loading',userId:null});await h.settle();assert.equal(h.timerCount,0);
 assert.ok(!h.links().some(link=>text(link)==='Перейти в личный кабинет'));
 h.setRead(async()=>{throw Error('Synthetic unavailable');});h.setAuth({state:'signed-in',userId:owner});await h.settle();
 assert.equal(h.timerCount,0);assert.deepEqual(h.navigation,[]);assert.ok(h.buttons().includes('Проверить статус'));
 followCabinet(h,'/cabinet/obyavleniya','Мои объявления');h.stop();
 assert.deepEqual(h.receipts,[]);
});
test('a different owner, null readback and late old response cannot navigate',async()=>{
 const h=mount();let release;h.setRead(()=>new Promise(resolve=>release=resolve));await h.settle();
 h.setRead(async()=>null);h.setAuth({state:'signed-in',userId:'30000000-0000-4000-8000-000000000003'});await h.settle();
 release({order:{id:payment,status:'succeeded'},fulfillment:null});await h.settle();assert.equal(h.timerCount,0);assert.deepEqual(h.navigation,[]);h.stop();
});
test('unmounting a confirmed receipt leaves no timer or navigation',async()=>{
 const h=mount();await h.settle();assert.equal(h.timerCount,0);h.stop();assert.equal(h.timerCount,0);assert.deepEqual(h.navigation,[]);assert.deepEqual(h.receipts,[]);
});

test('a simulated capture waits for the purchased placement before returning to the cabinet',async()=>{
 const h=mount({localSimulation:true});
 try{
  await h.settle();await h.tick();
  assert.deepEqual(h.navigation,[]);
  assert.ok(h.buttons().includes('Проверить статус'));
  h.setResult({order:{id:payment,status:'succeeded'},fulfillment:{publishedAt:'2026-11-16T12:00:00Z'}});
  await h.tick();
  assert.deepEqual(h.navigation,[]);
  assert.equal(h.timerCount,0);
  followCabinet(h,'/cabinet/obyavleniya');
  assert.deepEqual(h.receipts,[{owner,cabinet:'/cabinet/obyavleniya',result:'fulfilled'}]);
 }finally{h.stop();}
});

test('status checks continue when the worker needs its first 30-second retry', async () => {
 let elapsed = 0;
 const h = mount({testCheckout:false}, ms => { elapsed += ms; });
 h.setRead(() => elapsed < 30000
  ? {order:{id:payment,status:'pending'},fulfillment:null}
  : {order:{id:payment,status:'succeeded'},fulfillment:{publishedAt:'2026-11-16T12:00:00Z'}});
 await h.settle();
 while (h.timerCount && !h.navigation.length && h.reads.length <= 11) await h.tick();
 assert.deepEqual(h.navigation, []);
 assert.equal(h.timerCount,0);
 followCabinet(h,'/cabinet/obyavleniya');
 assert.deepEqual(h.receipts,[{owner,cabinet:'/cabinet/obyavleniya',result:'fulfilled'}]);
 assert.ok(h.reads.length <= 11);
 h.stop();
});

test('a provider return reads back the bounded 15-second follow-up promptly and never assumes success',async t=>{
 const storage=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
 Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:()=>payment,removeItem(){}}});
 t.after(()=>{if(storage)Object.defineProperty(globalThis,'sessionStorage',storage);else delete globalThis.sessionStorage;});
 for(const lag of [500,1050,1600,null]){
  let elapsed=0,followup;
  const h=mount({workRequest:true},ms=>{elapsed+=ms;});
  try{
   h.setRead((user,id,{returning})=>{
    assert.equal(user,owner);assert.equal(id,payment);assert.equal(returning,true);
    if(elapsed>=15000)followup??=elapsed;
    const complete=lag!==null&&followup!==undefined&&elapsed>=followup+lag;
    return {testPublication:true,order:{id,status:complete?'succeeded':'pending'},fulfillment:complete?{publishedAt:'2026-11-16T12:00:00Z'}:null};
   });
   await h.settle();
   while(h.timerCount&&h.reads.length<=11){
    assert.equal(h.timerCount,1);assert.deepEqual(h.navigation,[]);await h.tick();
   }
   assert.equal(h.timerCount,0);
   assert.ok(h.reads.length<=11);
   if(lag===null){
    assert.equal(h.reads.length,11);assert.equal(elapsed,150500);
    assert.deepEqual(h.navigation,[]);assert.deepEqual(h.receipts,[]);
   }else{
    assert.deepEqual(h.navigation,['/cabinet/zakazy']);
    assert.deepEqual(h.receipts,[{owner,cabinet:'/cabinet/zakazy',result:'fulfilled'}]);
    assert.ok(elapsed-followup<=3000,'post-follow-up read took '+(elapsed-followup)+' ms');
    assert.ok(elapsed<=19000);
   }
  }finally{h.stop();}
 }
});

test('a bank app can stay open beyond the polling window without consuming checks in the background',async t=>{
 const original=Object.getOwnPropertyDescriptor(globalThis,'document');
 const tab=Object.assign(new EventTarget(),{visibilityState:'visible'});
 Object.defineProperty(globalThis,'document',{configurable:true,value:tab});
 t.after(()=>{if(original)Object.defineProperty(globalThis,'document',original);else delete globalThis.document;});
 const change=value=>{tab.visibilityState=value;tab.dispatchEvent(new Event('visibilitychange'));};
 const h=mount();
 try{
  h.setResult({order:{id:payment,status:'pending'},fulfillment:null});
  await h.settle();
  change('hidden');
  while(h.timerCount&&h.reads.length<=11)await h.tick();
  assert.equal(h.reads.length,1,'background timers must preserve the read budget');
  assert.equal(h.timerCount,0);
  assert.deepEqual(h.navigation,[]);
  change('visible');change('visible');
  await h.settle();
  assert.equal(h.reads.length,2,'exactly one overdue check on return');
  assert.equal(h.timerCount,1);
  change('hidden');
  await h.tick();
  h.stop();
  change('visible');
  await h.settle();
  assert.equal(h.reads.length,2,'leaving checkout cancels the deferred read');
  assert.equal(h.timerCount,0);
 }finally{h.stop();}
});

test('slow outgoing navigation and cabinet resume preserve both return checks for the provider',async t=>{
 const storage=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
 let marker=null;
 Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:()=>marker}});
 t.after(()=>{if(storage)Object.defineProperty(globalThis,'sessionStorage',storage);else delete globalThis.sessionStorage;});
 const pending={testPublication:true,order:{id:payment,status:'pending'},fulfillment:null};
 for(const [phase,resume] of [['outgoing',false],['cabinet',true],['returned',false]]){
  const h=mount({workRequest:true,resume});
  try{
   h.setResult(pending);
   await h.settle();
   // Dispatch writes the marker before the browser commits the cross-origin navigation.
   marker=payment;
   for(let i=0;i<6;i++)await h.tick();
   assert.equal(h.reads.length,7);
   assert.deepEqual(h.reads.map(([, ,options])=>options.returning),Array(7).fill(phase==='returned'),phase);
   assert.deepEqual(h.navigation,[]);
  }finally{h.stop();}
 }
});

test('only an explicit refresh requests a server recheck for an already-linked TEST work order',async()=>{
 for(const hosted of [true,false]){
  const h=mount({workRequest:true,testCheckout:hosted,resume:true});
  try{
   h.setResult({...(hosted?{testPublication:true}:{}),order:{id:payment,status:'pending'},fulfillment:null});
   await h.settle();
   await h.tick();
   assert.equal(h.reads.some(([, ,options])=>options.requestRecheck===true),false);
   await h.click('Проверить статус');
   assert.equal(h.reads.at(-1)[2].requestRecheck===true,hosted);
   assert.deepEqual(h.reads.at(-1).slice(0,2),[owner,payment]);
   await h.tick();
   assert.equal(h.reads.at(-1)[2].requestRecheck===true,false);
   assert.deepEqual(h.navigation,[]);
  }finally{h.stop();}
 }
});
