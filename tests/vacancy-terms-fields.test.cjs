const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
function load(name){const out={};new Function('exports','require',ts.transpileModule(fs.readFileSync('src/components/work/'+name+'.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText)(out,key=>{
 if(['react','react/jsx-runtime','lucide-react'].includes(key))return require(key);
 if(key==='@/components/DropdownSelect')return load('../DropdownSelect');
 if(key==='../ruble-input')return require('../src/components/ruble-input.ts');
 if(key==='./WorkAmountField')return load('WorkAmountField');throw Error('Unapproved field dependency');
});return out;}
test('vacancy terms share one desktop row and work format/schedule are actual selectable values',()=>{
 const html=renderToStaticMarkup(React.createElement(load('VacancyTermsFields').VacancyTermsFields,{salary:'45000.50',schedule:'5/2',workFormat:'На месте'}));
 assert.match(html,/lg:grid-cols-3/);assert.match(html,/name="salary"[^>]*value="45000.50"/);assert.equal(html.match(/aria-haspopup="listbox"/g)?.length,2);assert.doesNotMatch(html,/<select/);
 assert.match(html,/name="schedule" value="5\/2"/);assert.match(html,/name="workFormat" value="На месте"/);
 assert.match(html,/>5\/2</);assert.match(html,/>На месте</);
 const terms=load('VacancyTermsFields').VacancyTermsFields({});
 const format=terms.props.children[2];
 assert.ok(format.props.values.includes('Удалённо'));
});
test('reopening a previously free-text work format does not silently erase its saved meaning',()=>{
 const html=renderToStaticMarkup(React.createElement(load('VacancyTermsFields').VacancyTermsFields,{schedule:'Неделя через неделю',workFormat:'На объекте заказчика'}));
 assert.match(html,/name="schedule" value="Неделя через неделю"/);assert.match(html,/name="workFormat" value="На объекте заказчика"/);
});
