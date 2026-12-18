import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
globalThis.window = {};
await import('../js/calculator.js');
await import('../js/projects.js');
const c = window.AIVideoCalculator, store = window.AIVideoProjectStore;
const db = JSON.parse(await readFile(new URL('../data/pricing.json', import.meta.url),'utf8'));
const same = (x,y) => assert.ok(Math.abs(x-y)<1e-10, x+' != '+y);
const at = '2026-12-18T18:00:00Z';
const fx = {usdRub:83.3155, usdSek:10.558634, rateDate:at, rateSource:'manual', rateUpdatedAt:at};
const defaults = c.normalizeFinance(fx);
const se = c.readPackage('dreamina',defaults);
assert.deepEqual(se,{price:169,units:1575,currency:'SEK',preset:'individual-se'});
assert.deepEqual(c.readPackage('dreamina',{}),se);
assert.equal(defaults.markupValue,3);
assert.equal(defaults.markupMode,'percent');
const simple = c.packageCost(se,{...fx,markupMode:'none'});
const withFee = c.packageCost(se,defaults);
assert.equal(simple.packageUsd.toFixed(6),'16.005858');
assert.equal(simple.packageRub.toFixed(2),'1333.54');
assert.equal(simple.unitRub.toFixed(6),'0.846690');
assert.equal((70*simple.unitRub).toFixed(2),'59.27');
assert.equal(withFee.effectiveUsdRub.toFixed(4),'85.8150');
assert.equal(withFee.packageRub.toFixed(2),'1373.54');
assert.equal(withFee.unitRub.toFixed(6),'0.872090');
assert.equal((withFee.unitRub*70).toFixed(2),'61.05');
same(withFee.packageUsd,169/fx.usdSek);
same(withFee.packageRub,169/fx.usdSek*fx.usdRub*1.03);
same(c.packageCost(se,{...fx,markupMode:'fixed',markupValue:3.75}).unitRub,169/fx.usdSek*(fx.usdRub+3.75)/1575);
for (const mode of ['fixed','percent','none']) {
  same(c.packageCost(se,{...fx,markupMode:mode,markupValue:0}).packageRub,simple.packageRub);
  assert.throws(()=>c.unitPriceRub('dreamina-plus',{...fx,markupMode:mode,markupValue:99},db));
}
for (const id of ['kling','syntex','dreamina']) {
  for (const [currency,rub] of [['USD',169*fx.usdRub*1.03],['SEK',withFee.packageRub],['RUB',169]]) {
    const settings = {...defaults};
    const pack = {...se,currency,preset:'custom'};
    c.writePackage(settings,id,pack);
    const reread = c.readPackage(id,c.normalizeFinance(JSON.parse(JSON.stringify(settings))));
    assert.deepEqual(reread,pack);
    same(c.unitPriceRub(id,settings,db),rub/1575);
    assert.equal(c.packageCost(pack,settings).markupApplied,currency!=='RUB');
  }
}
same(c.unitPriceRub('own',defaults,{providers:{own:{custom:true,package:{currency:'SEK',price:169,units:1575}}}}),withFee.unitRub);
for (const legacy of [
  {dreaminaPackageUsd:11,dreaminaPackageTokens:3885},
  {dreaminaPackageCurrency:'USD',dreaminaPackagePrice:11,dreaminaPackageTokens:3885},
  {dreaminaPackageUsd:169/fx.usdSek,dreaminaPackageTokens:1575,dreaminaPackagePreset:'custom'}
]) {
  const migrated=c.normalizeFinance({...fx,...legacy,manualTokenTariffs:{t:42}});
  assert.deepEqual(c.readPackage('dreamina',migrated),se);
  assert.equal(migrated.manualTokenTariffs.t,42);
  assert.deepEqual(c.normalizeFinance(migrated),migrated);
}
assert.equal(c.readPackage('dreamina',c.normalizeFinance({dreaminaPackageUsd:15,dreaminaPackageTokens:1575})).currency,'USD');
assert.equal(c.readPackage('dreamina',c.normalizeFinance({dreaminaPackageUsd:36,dreaminaPackageTokens:3885})).price,36);
const direct={base_code:'USD',time_last_update_utc:at,rates:{RUB:83.315541,SEK:10.558634}};
assert.equal(c.marketPair(direct).usdRub,83.315541);
assert.equal(c.marketPair(direct).usdSek,10.558634);
assert.equal(c.marketPair({Date:at,Valute:{USD:{Nominal:1,Value:80},SEK:{Nominal:10,Value:75}}},true).usdSek,80/7.5);
for (const invalid of [{...direct,rates:{RUB:80}},{...direct,base_code:'EUR'},{...direct,time_last_update_utc:'invalid'}]) {
  assert.throws(()=>c.marketPair(invalid));
}
const row={id:'a',provider:'dreamina',modelId:'model',variantId:'video',variantLabel:'Видео',duration:7,units:70,recordedAt:at,rub:70*simple.unitRub};
row.finance = c.financeSnapshot(row,{...fx,markupMode:'none'},se,'Basic',at);
assert.equal(row.finance.rub,row.rub);
const project={id:'p',status:'completed',completedAt:at,updatedAt:at,meta:{priceMode:'custom',customQuotedPrice:5000},
  actualItems:[row,{...row,finance:undefined,provider:'dreamina-plus',id:'b',rub:10}],items:[{...row,qty:2,generationsPerVideo:3}]};
const copy=structuredClone(project);
const when='2026-12-19T10:00:00Z';
const preview=scope=>c.repriceProject(project,'dreamina',se,'Basic',defaults,scope,when);
assert.equal(preview('estimate').count,1);
assert.deepEqual(preview('estimate').project.actualItems,project.actualItems);
assert.deepEqual(preview('actual').project.items,project.items);
const change=preview('both');
assert.equal(change.count,2);
assert.equal(change.after.quotedPrice,5000);
assert.equal(change.project.status,'completed');
assert.equal(change.project.actualItems[0].recordedAt,at);
assert.equal(change.project.actualItems[0].finance.recordedAt,when);
assert.equal(change.project.actualItems[0].costHistory[0].finance.rub,row.rub);
assert.equal(change.project.actualItems[1].rub,10);
same(change.after.actualCost,70*withFee.unitRub+10);
same(change.after.estimateCost,6*70*withFee.unitRub);
assert.throws(()=>c.repriceProject(project,'dreamina-plus',se,'Basic',defaults,'actual',when));
assert.deepEqual(project,copy);
const self={...project,meta:{...project.meta,costOnly:true}};
const selfPreview=scope=>c.repriceProject(self,'dreamina',se,'Basic',defaults,scope,when);
assert.throws(()=>selfPreview('both'));
assert.throws(()=>selfPreview('estimate'));
assert.deepEqual(selfPreview('actual').project.items,project.items);
assert.equal(selfPreview('actual').after.quotedPrice,null);
const repeat=c.repeatSnapshot(row,when);
assert.equal(repeat.rub,row.rub);
assert.equal(repeat.markupMode,'none');
assert.equal(repeat.repeatedFrom,row.id);
assert.equal(repeat.recordedAt,when);
assert.equal(c.repeatSnapshot({...row,finance:null},when).legacy,true);
const stale={...project,status:'active',updatedAt:'2099-12-19T10:00:00Z',actualItems:[]};
assert.deepEqual(store.mergeImportedProjects([project],{projects:[stale,stale]},{}),[project]);
const legacy={actualItems:[row],projectItems:[]};
const added=store.mergeImportedProjects([project],legacy,{});
assert.equal(added.length,2);
assert.equal(store.mergeImportedProjects(added,legacy,{}).length,2);
assert.throws(()=>store.mergeImportedProjects([project],{providers:[]},{}));
console.log('Finance, history, currency pairs and restoration tests OK');
