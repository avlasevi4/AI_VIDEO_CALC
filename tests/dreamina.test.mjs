import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {credits,plan,matches,prompt,schemaCheck,cli,read,durationGrid,slotTitle,batchBySlot} from '../scripts/dreamina-core.mjs';
import {compile,base,analyzeGrid} from '../scripts/dreamina-build.mjs';
const ctx={window:{}};
for (const name of ['pricing','calculator']) vm.runInNewContext(readFileSync(new URL('../js/'+name+'.js', import.meta.url),'utf8'),ctx);
const {mergeDreamina,localPricing}=ctx.window.AIVideoPricing;
const {calculateSelection}=ctx.window.AIVideoCalculator;
assert.throws(()=>schemaCheck({subcommands:[]}));
for (const bad of [undefined,{}, {maxCredits:null},{maxCredits:12,error:{}},{maxCredits:0,generationDiff:[{}]},{maxCredits:-1},{maxCredits:'12'}])assert.equal(credits(bad),null);
assert.equal(credits({maxCredits:0}),0);
await assert.rejects(cli('node create video','--run'),/Недопустимая/);
const catalog=[{type:'video',model:'dreamina_happywan',displayName:'HappyWan',modes:[
  {name:'t2v',references:{min:0,max:0},flags:[{flag:'--ratio',values:['16:9']},{flag:'--duration',min:4,max:45,step:1},{flag:'--count',min:1,max:4},{flag:'--resolution',values:['720P']}]}
]}];
const tasks=plan(catalog);
assert.deepEqual(tasks.map(t=>t.duration),[4,5,10,15,20,25,30,35,40,45]);
assert.deepEqual(durationGrid(3,27),[3,5,10,15,20,25,27]);
assert.deepEqual(durationGrid(5,15),[5,10,15]);
assert.deepEqual(durationGrid(4,4),[4]);
assert.deepEqual(durationGrid(4,30),[4,5,10,15,20,25,30]);
const t=tasks[0];
assert.equal(t.inputSeconds,0);
const node={title:t.title,status:'empty',type:'video',generation:{ratio:'16:9',resolution:'720P',mode:'t2v',model:t.model,durationSeconds:4,outputCount:1,prompt,references:[]}};
assert.ok(matches(node,t,{}));
node.generation.outputCount=2;
assert.ok(!matches(node,t,{}));
const scope='demo';
const snapshot={scope,points:{}};
const report={changes:[],failed:[],checked:1};
const add=t=>snapshot.points[t.title]={...t,units:t.duration*15,checked:'2026-12-15T16:30:00Z'};
add(t);
const price=(db,d,manualTokenTariffs)=>calculateSelection(db,{usdRub:70,markupMode:'none',dreaminaPackageUsd:9,dreaminaPackageTokens:1000,manualTokenTariffs},t.modelId,t.variantId,d);
const load=()=>mergeDreamina(base,compile(catalog,snapshot,report,scope));
assert.throws(()=>compile(catalog,snapshot,report,'different'));
assert.equal(price(load(),4).units,60);
assert.throws(()=>price(load(),5));
tasks.forEach(add);
const original=structuredClone(snapshot);
delete original.points[tasks[1].title];
const inspect=(prev=original)=>analyzeGrid(compile(catalog,snapshot,report,scope),prev);
assert.equal(inspect().proportional,1);
assert.equal(inspect().compared,1);
assert.equal(inspect().differences.length,0);
assert.equal(inspect({...original,scope:'other'}).compared,0);
for(const p of Object.values(snapshot.points))p.units+=50;
assert.equal(inspect().offset,1);
assert.equal(inspect().proportional,0);
tasks.forEach(add);
assert.equal(price(load(),5).quoteStatus,'exact');
assert.equal(price(load(),6).quoteStatus,'estimate');
snapshot.points[tasks[1].title].units=90;
assert.equal(inspect().nonlinear.length,1);
assert.deepEqual(inspect().differences[0].slice(2),[5,75,90]);
assert.equal(price(load(),5).units,90);
assert.equal(price(load(),6).units,102);
assert.equal(price(load(),10).quoteStatus,'exact');
assert.equal(price(load(),10).units,150);
assert.equal(price(load(),10,{[t.modelId+'::'+t.variantId]:{unitsByDuration:{10:321}}}).units,321);
assert.equal(price(load(),10).rub,94.5);
const ten=tasks.find(t=>t.duration===10);
report.failed.push({title:ten.title});
assert.equal(inspect().incomplete,1);
assert.equal(inspect().nonlinear.length,0);
assert.match(price(load(),10).calculationNote,/Прошлая/);
delete snapshot.points[ten.title];
assert.throws(()=>price(load(),10),/неизвестна/);
assert.equal(await localPricing(base),base);
assert.equal(base.models.find(m=>m.id===t.modelId),undefined);
// A change of rate at a 10 s reference must affect both adjacent intervals.
const videoCatalog=structuredClone(catalog);
Object.assign(videoCatalog[0].modes[0],{name:'m2v',references:{min:1,max:1,types:[{mediaType:'video',max:1}]}});
const videoTasks=plan(videoCatalog);
const videoPoints={};
for(const task of videoTasks)videoPoints[task.title]={...task,checked:'2026-12-15T17:00:00Z',
  units:task.duration*10+({5:50,10:120,15:150})[task.inputSeconds]};
const videoReport=compile(videoCatalog,{scope,points:videoPoints},{changes:[],failed:[],checked:30},scope);
const videoDb=mergeDreamina(base,videoReport);
const videoPrice=input=>calculateSelection(videoDb,{},t.modelId,'cli-video'+input+'-720p',10);
assert.equal(videoTasks.length,30);
assert.equal(videoPrice(9).units,206);
assert.equal(videoPrice(10).units,220);
assert.equal(videoPrice(10).quoteStatus,'exact');
assert.equal(videoPrice(11).units,226);
assert.equal(videoPrice(11).quoteStatus,'estimate');
const priorVideo={scope,points:Object.fromEntries(Object.entries(videoPoints).filter(([,p])=>p.inputSeconds!==10))};
const comparison=analyzeGrid(videoReport,priorVideo);
assert.equal(comparison.comparedInputs,10);
assert.equal(comparison.differences.length,10);
assert.equal(comparison.differences[0][4]-comparison.differences[0][3],20);
ctx.window.location = {origin:'https://example.org'};
const web = await localPricing(base);
assert.equal(web.models.filter(m=>m.provider==='dreamina').length,11);
for (const [model,expected] of [['happywan',120],['seedance-25-flash',192]]) {
  const result=calculateSelection(web,{},'dreamina-'+model,'cli-first-720p',8);
  assert.equal(result.units,expected);
  assert.equal(result.quoteStatus,'estimate');
  assert.match(result.calculationNote,/По формуле/);
}
assert.equal(calculateSelection(web,{},'dreamina-happywan','cli-video9-720p',8).units,255);
assert.equal(calculateSelection(web,{},'dreamina-seedance-25','cli-video7-480p',8).units,195);
assert.equal(calculateSelection(web,{},'dreamina-seedance-25-flash','keyframes-720p',8).units,192);
const price26=(id,variant,d)=>calculateSelection(web,{},'dreamina-seedance-'+id,'cli-'+variant,d);
for(const [id,res,plain,vid] of [['26-flash','720p',10,10],['26-flash','1080p',25,25],
  ['26','720p',37,29],['26','1080p',91,91],['26','4k',145,145]]){
  for(const d of [4,7,9,10,15,20,30]){
    for(const mode of ['first','frames','t2v','image'])assert.equal(price26(id,mode+'-'+res,d).units,d*plain);
    for(const n of [5,9,10,15,18,25])assert.equal(price26(id,'video'+n+'-'+res,d).units,(d+n)*vid);
  }
  assert.ok(!web.models.find(m=>m.id==='dreamina-seedance-'+id).variants.some(v=>v.resolution==='480p'));
}
assert.equal(calculateSelection(web,{},'dreamina-happywan','cli-video18-720p',9).units,405);
assert.equal(price26('26-flash','video18-720p',9).units,270);
const slots=Array.from({length:15},(_,i)=>({model:'seedance_2.6',modelId:'dreamina-seedance-26',resolution:i%2?'720p':'1080p'}));
assert.equal(batchBySlot(slots).flat().length,slots.length);
for(const batch of batchBySlot(slots))assert.equal(new Set(batch.map(slotTitle)).size,batch.length);
await assert.rejects(cli('node edit video','--node-id','anything'),/Только черновики/);
assert.equal(JSON.stringify(web.providers),JSON.stringify(base.providers));
if(process.argv.includes('--live-snapshot')){
  const data=read('pricing.dreamina.json'), source=read('snapshot.json');
  const liveTasks=plan(read('catalog.json'));
  assert.equal(data.total,liveTasks.length);
  assert.equal(data.count,data.total);
  assert.equal(data.failed.length,0);
  assert.equal(analyzeGrid(data,read('previous.json')).incomplete,0);
  for(const task of liveTasks)assert.ok(source.points[task.title],task.title);
  const db=structuredClone(mergeDreamina(base,data));
  const interpolated=calculateSelection(db,{},'dreamina-happywan','cli-video9-720p',10);
  assert.equal(interpolated.quoteStatus,'estimate');
  const units=d=>calculateSelection(db,{},'dreamina-happywan','cli-video'+d+'-720p',10).units;
  assert.equal(interpolated.units,Math.round((units(5)+4*units(10))*2)/10);
  assert.equal(units(11),Math.round((4*units(10)+units(15))*2)/10);
  assert.equal(calculateSelection(db,{},'dreamina-happywan','cli-video10-720p',10).quoteStatus,'exact');
  assert.deepEqual(db.providers,base.providers);
  assert.deepEqual(db.models.filter(m=>m.provider!=='dreamina'),base.models.filter(m=>m.provider!=='dreamina'));
  for(const pt of Object.values(source.points)){
    const value=calculateSelection(db,{usdRub:80,dreaminaPackageUsd:15,dreaminaPackageTokens:1575},pt.modelId,pt.variantId,pt.duration);
    assert.equal(value.units,pt.units,pt.title);
    assert.equal(value.quoteStatus,'exact');
    const alias=value.variant.alias;
    if(alias)assert.equal(calculateSelection(db,{},pt.modelId,alias,pt.duration).units,pt.units);
  }
  for(const model of data.models)for(const variant of model.variants){
    for(let d=variant.billing.durationRange.min;d<=variant.billing.durationRange.max;d++){
      const r=calculateSelection(db,{},model.id,variant.id,d);
      assert.ok(Number.isFinite(r.units)&&r.units>=0);
      assert.equal(r.quoteStatus,variant.billing.confirmedDurations.includes(d)?'exact':'estimate');
    }
  }
  console.log('Live quote checks:',Object.keys(source.points).length);
}
console.log('Dreamina tests OK');
