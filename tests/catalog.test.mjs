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
assert.deepEqual(JSON.parse(JSON.stringify(db.models.filter(m=>!['dreamina','kling'].includes(m.provider)))),
  raw.models.filter(m=>!['dreamina','kling'].includes(m.provider)));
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
console.log('Catalog checks passed',counts);
