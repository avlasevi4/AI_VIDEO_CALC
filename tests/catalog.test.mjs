import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL('../'+file,import.meta.url),'utf8');
const ctx={window:{location:{origin:'https://example.org'}}};
for(const name of ['calculator','pricing'])vm.runInNewContext(read('js/'+name+'.js'),ctx);
const raw=JSON.parse(read('data/pricing.json'));
const db=await ctx.window.AIVideoPricing.localPricing(raw);
const {calculateSelection}=ctx.window.AIVideoCalculator;
for(const m of db.models){
  assert.equal(new Set(m.variants.map(v=>v.id)).size,m.variants.length,m.id);
  for(const v of m.variants.filter(v=>v.archive))assert.ok(v.replacement,m.id+'/'+v.id);
}
assert.deepEqual(JSON.parse(JSON.stringify(db.models.filter(m=>!['dreamina','kling'].includes(m.provider) && !raw.syntexCatalog.rows.some(row=>row.modelId===m.id)))),
  raw.models.filter(m=>!['dreamina','kling'].includes(m.provider) && !raw.syntexCatalog.rows.some(row=>row.modelId===m.id)));
const counts={Kling:0,Dreamina:0,offers:0};
for (const row of raw.videoCatalog.rows){
  const model=db.models.find(m=>m.variants.some(v=>v.catalog?.id===row.id));
  assert.ok(model,row.id);
  for (const [mode,quality,refs,points] of row.samples) {
    const input=refs.reduce((a,b)=>a+b,0);
    const candidates=model.variants.filter(v=>v.catalog?.id===row.id && v.catalog.quality===quality &&
      v.inputSeconds===input && v.catalog.mode===(mode==='Omni · 2 видео и фото'?'Omni с видео':mode));
    for (const [seconds,price,offer] of points){
      for(const promo of offer==null?[false]:[false,true]){
        const v=candidates.find(v=>v.catalog.promo===promo);
        const key=[row.id,mode,quality,refs.join('+'),seconds,promo].join(' · ');
        assert.ok(v,key);
        const expected=promo?offer:price;
        const rate=(promo?row.promo:row.rates)[quality];
        const billed=seconds+(row.formula==='minimum'?Math.max(input,seconds):row.formula==='sum'?input:0);
        assert.equal(rate*billed+(row.hdr?.[quality]||0)*seconds,expected,key);
        const result=calculateSelection(db,{},model.id,v.id,seconds,null,refs);
        assert.equal(result.units,expected,key);
        assert.equal(result.quoteStatus,'exact',key);
        if (input>1) assert.equal(calculateSelection(db,{},model.id,v.id,seconds,null,[1,input-1]).quoteStatus,'estimate',key);
        if(promo)counts.offers++;
        else counts[row.provider]++;
      }
    }
  }
}
assert.deepEqual(counts,{Kling:230,Dreamina:1245,offers:27});
const price=(m,v,d,settings={})=>calculateSelection(db,settings,m,v,d);
assert.equal(price('kling-40','omni-reference-video-720',10).units,120);
assert.equal(price('kling-40','video20-720',10).units,180);
assert.equal(price('kling-40-hdr','video5-1080',10).units,210);
assert.equal(price('kling-45','t2v-1080',7).quoteStatus,'estimate');
assert.equal(price('kling-45','t2v-1080',7).units,105);
assert.throws(()=>price('kling-45','t2v-1080',46));
assert.throws(()=>price('kling-o1-old','720-na',7));
assert.equal(price('dreamina-seedance-25','cli-video5-720p',10).units,435);
assert.equal(price('dreamina-seedance-25','cli-frames-720p',10,{manualTokenTariffs:{'dreamina-seedance-25::720p':{unitsByDuration:{10:301}}}}).units,301);
assert.equal(price('kling-45','t2v-1080',10,{manualTokenTariffs:{'kling-45::t2v-1080':{unitsByDuration:{10:135}}}}).units,135);
const checked={};
let latest=0;
for (const row of raw.syntexCatalog.rows) {
  if(row.provided) continue; // User prices are not verified Basic quotes.
  for (const [mode,key,quality,input,points] of row.samples) {
    const id=row.flat ? key+(row.inputs?'-in'+input:'') : key+(!row.matchInput&&input||'')+'-'+quality.split(' ')[0].toLowerCase();
    for (const [duration,price,date] of points) {
      const result=calculateSelection(db,{},row.modelId,id,duration,0,input ? [input] : []);
      const which=[row.name,mode,quality,input,duration].join(' · ');
      assert.equal(result.units,price,which);
      assert.equal(result.quoteStatus,'exact',which);
      const verified=date||row.checked||raw.syntexCatalog.checked;
      assert.ok(result.calculationNote.endsWith(verified.split('-').reverse().join('.')),which);
      if(verified===raw.syntexCatalog.lastChecked) latest++;
      checked[row.modelId]=(checked[row.modelId]||0)+1;
    }
  }
}
assert.deepEqual(checked,{
  'syntx-kling-45':56,'syntx-kling-40':147,'syntx-happywan':201,'syntx-happywan-prime':201,
  'syntx-kling':156,'syntx-seedance':45,'syntx-grok-imagine':19,'syntx-runway':12,
  'syntx-wan':94,'syntx-happyhorse':28,'syntx-hailuo':39,'syntx-switchx':28,
  'syntx-veo':85,'syntx-higgsfield':2,'syntx-midjourney-video':2,'syntx-heygen':3
});
assert.equal(latest,836);
for(const m of db.models.filter(m=>m.provider==='syntex')){
  for(const v of m.variants.filter(v=>v.catalog)){
    const b=v.billing;
    const ds=b.allowedDurations || Array.from({length:b.durationRange.max-b.durationRange.min+1},(_,i)=>i+b.durationRange.min);
    for(const d of ds){
      const quote=price(m.id,v.id,d);
      assert.ok(Number.isFinite(quote.rub)&&quote.units>0,m.id+' '+v.id+' '+d);
      const sampled=b.type==='fixed_generation'||v.catalog.samples[d];
      assert.equal(quote.quoteStatus,sampled ? (v.catalog.provided?'provided':'exact') : 'estimate');
    }
  }
}
const flash='syntx-seedance-26-flash';
const flashModel=db.models.find(m=>m.id===flash);
assert.equal(flashModel.status,'unverified');
assert.equal(flashModel.verifiedAt,undefined);
assert.equal(flashModel.variants.length,4);
for(const mode of ['first','frames']){
  for(const [quality,tokens,rubles,dreamina] of [['720p',74,'183.91',100],['1080p',146,'362.85',250]]){
    const key=mode+'-'+quality;
    const quote=price(flash,key,10);
    assert.equal(quote.quoteStatus,'provided');
    assert.match(quote.calculationNote,/без дополнительной скидки/);
    assert.equal(quote.units,tokens);
    assert.equal(quote.rub.toFixed(2),rubles);
    assert.equal(price(flash,key,10,{syntexPackageRub:1000,syntexPackageTokens:500}).rub,tokens*2);
    assert.equal(price(flash,key,10,{manualTokenTariffs:{[flash+'::'+key]:{unitsByDuration:{10:63}}}}).units,63);
    assert.equal(price('dreamina-seedance-26-flash','cli-'+key,10).units,dreamina);
    for (let d=4; d<=30; d++) {
      if (d===10) continue;
      const r=price(flash,key,d);
      assert.equal(r.units,tokens*d/10);
      assert.equal(r.quoteStatus,'estimate');
      assert.match(r.calculationNote,/Пропорционально цене пользователя за 10 с/);
      assert.ok(Math.abs(r.rub-tokens*d/10*1690/680)<1e-8);
    }
    for(const d of [3,5.5,31]) assert.throws(()=>price(flash,key,d));
    assert.throws(()=>calculateSelection(db,{},flash,key,10,0,[5]));
  }
}
assert.equal(price('syntx-midjourney-video','hd',24).units,44);
assert.equal(price('syntx-higgsfield','turbo',10).units,18);
assert.equal(price('syntx-heygen','avatar',15).units,18);
assert.equal(price('syntx-runway','gen4',5).units,14);
assert.equal(price('syntx-runway','gen4',10).units,21);
assert.throws(()=>price('syntx-runway','gen4',7));
assert.throws(()=>price('syntx-veo','12-ref-4k',9));
assert.throws(()=>calculateSelection(db,{},'syntx-grok-imagine','v2v',8,0,[5]));
assert.equal(price('syntx-wan','27-ref-video-720-in5',10).units,90);
assert.equal(price('syntx-switchx','flux3-continue-1080-in10',5).units,135);
assert.equal(price('syntx-runway','gen4',10,{syntexManualUnits:{'syntx-runway::gen4::10':31}}).units,31);
assert.equal(price('syntx-happywan','video10-720p',15).quoteStatus,'exact');
assert.equal(price('syntx-happywan','video7-720p',15).quoteStatus,'estimate');
assert.equal(price('syntx-happywan','extend10-720p',5).units,120);
assert.equal(price('syntx-happywan-prime','extend10-720p',5).units,110);
assert.equal(price('syntx-happywan-prime','edit-720p',10).units,160);
assert.throws(()=>price('syntx-happywan','extend1-720p',10));
for (const id of ['syntx-seedance-20','syntx-seedance-25']){
  assert.deepEqual(structuredClone(db.models.find(m=>m.id===id)), raw.models.find(m=>m.id===id));
}
assert.throws(()=>price('syntx-kling-40','video10-480p',5));
assert.throws(()=>calculateSelection(db,{},'syntx-kling-40','video10-720p',5,0,[5]));
assert.equal(price('syntx-kling','o1-v2v',10,{syntexManualUnits:{'syntx-kling::o1-v2v::10':112}}).units,112);
assert.ok(!db.providers['dreamina-plus']);
assert.ok(!db.models.some(m=>m.provider==='dreamina-plus'));
console.log('Catalog checks passed',counts,'SYNTX',checked);
