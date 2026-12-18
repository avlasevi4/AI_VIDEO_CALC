import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

globalThis.window = {};
await import('../js/calculator.js');
const calc = globalThis.window.AIVideoCalculator;

assert.equal(calc.billableUnits({ type: 'rate_per_second', unitsPerSecond: 8 }, 5), 40);
assert.equal(calc.billableUnits({ type: 'duration_table', unitsByDuration: { 5: 17, 10: 31 } }, 10), 31);
assert.equal(calc.billableUnits({ type: 'duration_curve', unitsByDuration: { 4: 155, 10: 182.7, 20: 228.8 }, roundDigits: 1 }, 15), 205.8);
assert.equal(calc.billableUnits({ type: 'fixed_generation', units: 24 }, 99), 24);
assert.equal(calc.billableUnits({ type: 'manual_required' }, 5, 13.5), 13.5);
assert.throws(() => calc.billableUnits({ type: 'manual_required' }, 5, 0), /Укажите расход/);

const aggregateEstimate = calc.aggregateComparisons([
  { id: 'a', qty: 2, generationsPerVideo: 3 },
  { id: 'b', qty: 1, generationsPerVideo: 2 },
  { id: 'missing', qty: 4, generationsPerVideo: 1 }
], true, (item, count) => item.id === 'missing' ? { error: 'Нет аналога' } : { rub: count * 10, units: count * 2 });
assert.deepEqual(aggregateEstimate, { rub: 80, units: 16, compared: 2, missing: 1, total: 3 });

const aggregateActual = calc.aggregateComparisons([
  { id: 'a', qty: 20, generationsPerVideo: 30 },
  { id: 'b', qty: 10, generationsPerVideo: 10 }
], false, (_item, count) => ({ rub: count * 15, units: count * 3 }));
assert.deepEqual(aggregateActual, { rub: 30, units: 6, compared: 2, missing: 0, total: 2 });

const pricing = JSON.parse(await readFile(new URL('../data/pricing.json', import.meta.url), 'utf8'));
const settings = {
  usdRub: 75,
  klingPackageUsd: 10,
  klingPackageCredits: 660,
  syntexPackageRub: 1690,
  syntexPackageTokens: 680,
  markupMode: 'none',
  dreaminaPackageUsd: 12,
  dreaminaPackageTokens: 3885
};

const kling = calc.calculateSelection(pricing, settings, 'kling-30', '1080-na', 5);
assert.equal(kling.units, 40);
assert.ok(Math.abs(kling.usd - (40 * 10 / 660)) < 1e-12);
assert.ok(Math.abs(kling.rub - (40 * 10 / 660 * 75)) < 1e-12);

const dreamina = calc.calculateSelection(pricing, settings, 'dreamina-seedance-25', '720p', 5);
assert.equal(dreamina.units, 185);
assert.ok(Math.abs(dreamina.usd - (185 * 12 / 3885)) < 1e-12);
assert.ok(Math.abs(dreamina.rub - (185 * 12 / 3885 * 75)) < 1e-12);

for (const modelId of ['dreamina-seedance-25']) {
  const model = pricing.models.find(item => item.id === modelId);
  for (const variantId of ['480p', '720p', '1080p', 'omni-reference-480p', 'omni-reference-720p', 'omni-reference-1080p']) {
    const variant = model.variants.find(item => item.id === variantId);
    assert.equal(variant.billing.durationRange.min, 4, `${modelId}/${variantId} поддерживает минимум 4 секунды`);
    assert.doesNotThrow(() => calc.calculateSelection(pricing, settings, modelId, variantId, 4));
  }
}

for (const modelId of ['dreamina-seedance-25-flash']) {
  const model = pricing.models.find(item => item.id === modelId);
  assert.equal(model.variants.length, 6, 'Keyframes and video reference have separate regular and discounted rates');
  for (const [variantId, rate] of [['keyframes-480p', 11], ['keyframes-720p', 24]]) {
    const variant = model.variants.find(item => item.id === variantId);
    assert.deepEqual(variant.billing.durationRange, {min:4,max:30,step:1});
    for (const duration of [4,10,20,30]) {
      const result = calc.calculateSelection(pricing, settings, modelId, variantId, duration);
      assert.equal(result.units, rate * duration);
      const expectedRub = rate * duration * 12 / 3885 * 75;
      assert.ok(Math.abs(result.rub - expectedRub) < 1e-9);
    }
  }
  for (const [variantId, points] of [
    ['omni-reference-video-480p', {4:152,10:200,15:240,20:280,25:320,30:360}],
    ['omni-reference-video-720p', {4:323,10:425,15:510,20:595,25:680,30:765}],
    ['omni-reference-video-480p-full', {4:209,10:275,20:385,30:495}],
    ['omni-reference-video-720p-full', {4:456,10:600,20:840,30:1080}]
  ]) {
    for (const [duration, units] of Object.entries(points)) {
      const result = calc.calculateSelection(pricing, settings, modelId, variantId, Number(duration));
      assert.equal(result.units, units);
      assert.match(result.calculationNote, /длительность исходного видео/);
      const expectedRub = units * 12 / 3885 * 75;
      assert.ok(Math.abs(result.rub - expectedRub) < 1e-9);
    }
    for (const duration of [5,6,7,8,9]) {
      const result = calc.calculateSelection(pricing, settings, modelId, variantId, duration);
      assert.match(result.calculationNote, /интерполяция/);
    }
    assert.match(calc.calculateSelection(pricing, settings, modelId, variantId, 12).calculationNote, /интерполяция/);
  }
}

const flash = pricing.models.find(model => model.id === 'kling-40-flash');
assert.equal(flash.provider, 'kling');
assert.equal(flash.variants.length, 1);
assert.deepEqual(flash.variants[0].billing.durationRange, {min:3,max:20,step:1});
for (const [duration, credits] of [[3,18],[5,30],[10,60],[15,90],[20,120]]) {
  const result = calc.calculateSelection(pricing, settings, 'kling-40-flash', 'no-video-720', duration);
  assert.equal(result.units, credits);
  assert.ok(Math.abs(result.rub - credits * 750 / 660) < 1e-9);
}

const kling40 = pricing.models.find(model => model.id === 'kling-40');
assert.equal(kling40.provider, 'kling');
assert.equal(kling40.variants.length, 6, 'Kling 4.0 separates Omni with and without video from Keyframes at both resolutions');
for (const mode of ['omni-reference', 'keyframes']) {
  for (const [resolution, expected] of Object.entries({720: {3:30,5:50,10:100,30:300},1080: {3:45,5:75,10:150,30:450}})) {
    const variantId = `${mode}-${resolution}`;
    for (const [duration, units] of Object.entries(expected)) {
      const result = calc.calculateSelection(pricing, settings, 'kling-40', variantId, Number(duration));
      assert.equal(result.units, units, `Kling 4.0 ${variantId}, ${duration}s`);
      assert.ok(Math.abs(result.rub - units * 750 / 660) < 1e-9, 'Kling 4.0 uses the existing Kling credit package and exchange rate');
    }
    const variant = kling40.variants.find(variant => variant.id === variantId);
    assert.deepEqual(variant.billing.durationRange, {min:3,max:30,step:1});
  }
}

const kling40Video = {
  720: {5:166,10:196,15:226,20:256,25:300,30:360},
  1080: {5:249,10:294,15:339,20:384,25:450,30:540}
};
for (const [resolution, points] of Object.entries(kling40Video)) {
  const variantId = `omni-reference-video-${resolution}`;
  for (const [duration, units] of Object.entries(points)) {
    const result = calc.calculateSelection(pricing, settings, 'kling-40', variantId, Number(duration));
    assert.equal(result.units, units, `Confirmed Kling 4.0 video-reference point ${resolution}/${duration}`);
    assert.equal(result.calculationNote, undefined, 'confirmed points have no approximation warning');
    assert.ok(Math.abs(result.rub - units*750/660) < 1e-9);
  }
  for (let duration=3;duration<=30;duration++) {
    const result = calc.calculateSelection(pricing, settings, 'kling-40', variantId, duration);
    assert.ok(Number.isFinite(result.units) && result.units>0);
    if (duration<5) assert.match(result.calculationNote,/Предварительная/);
    else if (!(duration in points)) assert.match(result.calculationNote,/интерполяция/);
    const other = calc.calculateSelection(pricing, settings, 'kling-40', 'omni-reference-720', duration);
    if (resolution==='720') assert.ok(result.units>other.units,'video-reference price stays separate from no-video price');
  }
}
assert.equal(calc.calculateSelection(pricing,settings,'kling-40','omni-reference-video-720',22).units,273.6);
assert.equal(calc.calculateSelection(pricing,settings,'kling-40','omni-reference-video-1080',22).units,410.4);

assert.throws(()=>calc.calculateSelection(pricing,settings,'dreamina-plus-seedance-25','1080p',30));

const dreaminaOmniExpected = {
  'omni-reference-480p': { 4: 578, 10: 680, 20: 850, 30: 1020 },
  'omni-reference-720p': { 4: 1258, 10: 1480, 20: 1850, 30: 2220 },
  'omni-reference-1080p': { 4: 3094, 6: 3276, 10: 3640, 20: 4550, 25: 5005, 30: 5460 }
};
for (const modelId of ['dreamina-seedance-25']) {
  for (const [variantId, durations] of Object.entries(dreaminaOmniExpected)) {
    for (const [duration, expectedUnits] of Object.entries(durations)) {
      const result = calc.calculateSelection(pricing, settings, modelId, variantId, Number(duration));
      assert.equal(result.units, expectedUnits, `${modelId} ${variantId} / ${duration} сек`);
      const plainVariantId = variantId.replace('omni-reference-', '');
      const plainResult = calc.calculateSelection(pricing, settings, modelId, plainVariantId, Number(duration));
      assert.ok(result.units > plainResult.units, `${modelId} ${variantId} с видео дороже варианта без видео`);
    }
  }
}

const manualRateSettings = {
  ...settings,
  manualTokenTariffs: {
    'syntx-seedance-25::omni-reference-720': {
      unitsPerSecond: 30,
      sourceDuration: 10,
      sourceUnits: 300
    }
  }
};
const manualRate = calc.calculateSelection(pricing, manualRateSettings, 'syntx-seedance-25', 'omni-reference-720', 15);
assert.equal(manualRate.pricingMode, 'provider_units', 'built-in curve takes precedence over an old manual override');
assert.equal(manualRate.units, 462.6);
assert.equal(manualRate.rub, 462.6 * (1690 / 680));

const exactOverrideSettings = {
  ...settings,
  manualTokenTariffs: {
    'syntx-seedance-20::mini-480': {
      unitsByDuration: { 10: 99 }
    }
  }
};
const exactOverride = calc.calculateSelection(pricing, exactOverrideSettings, 'syntx-seedance-20', 'mini-480', 10);
assert.equal(exactOverride.pricingMode, 'manual_duration_override');
assert.equal(exactOverride.units, 99);
assert.equal(exactOverride.rub, 99 * (1690 / 680));
const baseAfterOverride = calc.calculateSelection(pricing, exactOverrideSettings, 'syntx-seedance-20', 'mini-480', 5);
assert.equal(baseAfterOverride.pricingMode, 'provider_units');
assert.equal(baseAfterOverride.units, 8.6);

const customPricing = JSON.parse(JSON.stringify(pricing));
customPricing.providers['custom-provider'] = {
  name: 'My AI',
  custom: true,
  unitPriceRub: 0.25,
  package: { price: 0.25, currency: 'RUB', units: 1 }
};
customPricing.models.push({
  id: 'custom-model',
  provider: 'custom-provider',
  name: 'Video Pro',
  variants: [{ id: 'custom-mode', label: '1080p Fast', billing: { type: 'rate_per_second', unitsPerSecond: 10 } }]
});
const customResult = calc.calculateSelection(customPricing, settings, 'custom-model', 'custom-mode', 6);
assert.equal(customResult.units, 60);
assert.equal(customResult.unitRub, 0.25);
assert.equal(customResult.rub, 15);
assert.equal(customResult.usd, null);

const customOverride = calc.calculateSelection(customPricing, {
  ...settings,
  manualTokenTariffs: { 'custom-model::custom-mode': { unitsByDuration: { 6: 72 } } }
}, 'custom-model', 'custom-mode', 6);
assert.equal(customOverride.pricingMode, 'manual_duration_override');
assert.equal(customOverride.units, 72);
assert.equal(customOverride.rub, 18);

const syntxOmniExpected = {
  'omni-reference-480': { 4: 155, 5: 159.6, 10: 182.7, 20: 228.8, 30: 274.9 },
  'omni-reference-720': { 4: 348.5, 5: 358.9, 10: 410.7, 20: 514.4, 30: 618 },
  'omni-reference-1080': { 4: 862.5, 5: 888.2, 10: 1016.4, 20: 1273, 30: 1529.6 }
};
for (const [variantId, durations] of Object.entries(syntxOmniExpected)) {
  for (const [duration, expectedUnits] of Object.entries(durations)) {
    const result = calc.calculateSelection(pricing, settings, 'syntx-seedance-25', variantId, Number(duration));
    assert.equal(result.units, expectedUnits, `SYNTX Seedance 2.5 ${variantId} / ${duration} сек`);
  }
}

// Контроль согласованной линейной серии Omni Reference с видео.
const comparisonSettings = {
  ...settings,
  usdRub: 75.05,
  dreaminaPackageUsd: 15,
  dreaminaPackageTokens: 1575
};
const dreaminaOmni5 = calc.calculateSelection(pricing, comparisonSettings, 'dreamina-seedance-25', 'omni-reference-720p', 5);
const dreaminaOmni30 = calc.calculateSelection(pricing, comparisonSettings, 'dreamina-seedance-25', 'omni-reference-720p', 30);
const syntxOmni5 = calc.calculateSelection(pricing, comparisonSettings, 'syntx-seedance-25', 'omni-reference-720', 5);
const syntxOmni30 = calc.calculateSelection(pricing, comparisonSettings, 'syntx-seedance-25', 'omni-reference-720', 30);
const syntxKeyframes30 = calc.calculateSelection(pricing, comparisonSettings, 'syntx-seedance-25', 'k-frames-720', 30);
assert.equal(dreaminaOmni5.units, 1295);
assert.equal(dreaminaOmni30.units, 2220);
assert.equal(syntxOmni5.units, 358.9);
assert.equal(syntxOmni30.units, 618);
assert.ok(syntxOmni30.units > syntxKeyframes30.units, 'видеореференс дороже режима без исходного видео');

const syntxKeyframesExpected = {
  'k-frames-480': { 4: 30.8, 30: 231.3 },
  'k-frames-720': { 4: 69.3, 30: 520 },
  'k-frames-1080': { 4: 171.6, 10: 429, 30: 1287 }
};
for (const [variantId, durations] of Object.entries(syntxKeyframesExpected)) {
  for (const [duration, expectedUnits] of Object.entries(durations)) {
    const result = calc.calculateSelection(pricing, settings, 'syntx-seedance-25', variantId, Number(duration));
    assert.equal(result.units, expectedUnits, `SYNTX Seedance 2.5 ${variantId} / ${duration} сек`);
  }
}

for (const resolution of ['480', '720', '1080']) {
  for (const duration of [4, 10, 20, 30]) {
    const withVideo = calc.calculateSelection(pricing, settings, 'syntx-seedance-25', `omni-reference-${resolution}`, duration);
    const withoutVideo = calc.calculateSelection(pricing, settings, 'syntx-seedance-25', `k-frames-${resolution}`, duration);
    assert.ok(withVideo.units > withoutVideo.units, `SYNTX ${resolution}p / ${duration} сек с видео дороже варианта без видео`);
  }
}

const syntxSeedance20Expected = {
  'mini-480': { 10: 17.1 },
  'mini-720': { 10: 38.6 },
  'mini-video-480': { 10: 17.1 },
  'mini-video-720': { 10: 39.3 },
  'fast-480': { 10: 24.2 },
  'fast-720': { 10: 54.4 },
  'fast-video-480': { 10: 24.3 },
  'fast-video-720': { 10: 54.5 },
  'pro-480': { 4: 20.2, 10: 50.4, 15: 75.7 },
  'pro-720': { 4: 45.4, 10: 113.4, 15: 170.1 },
  'pro-1080': { 4: 112.3, 10: 280.7, 15: 421 },
  'pro-4k': { 4: 233.3, 10: 583.2, 15: 874.8 },
  'pro-video-480': { 10: 52.7, 15: 77.5 },
  'pro-video-720': { 10: 118.4, 15: 174.2 },
  'pro-video-1080': { 10: 291.2, 15: 428.3 },
  'pro-video-4k': { 10: 594.9, 15: 874.8 }
};
for (const [variantId, durations] of Object.entries(syntxSeedance20Expected)) {
  for (const [duration, expectedUnits] of Object.entries(durations)) {
    const result = calc.calculateSelection(pricing, settings, 'syntx-seedance-20', variantId, Number(duration));
    assert.equal(result.units, expectedUnits, `SYNTX Seedance 2.0 ${variantId} / ${duration} сек`);
  }
}

const syntxKlingExpected = {
  't2v-15-720': { 5: 6, 10: 12 },
  't2v-15-1080': { 5: 21, 10: 42 },
  't2v-21-master-1080': { 5: 59, 10: 118 },
  't2v-25-turbo-1080': { 5: 17, 10: 34 },
  't2v-26-720': { 5: 14, 10: 28 },
  't2v-30-720': { 3: 9, 10: 30, 15: 45 },
  '30-1080-na': { 3: 15, 10: 50, 15: 75 },
  't2v-30-4k': { 3: 45, 10: 150, 15: 225 },
  't2v-30-turbo-720': { 3: 15, 10: 50, 15: 75 },
  't2v-30-turbo-1080': { 3: 21, 10: 70, 15: 105 },
  'o1-t2v': { 5: 32, 10: 64 }
};
for (const [variantId, durations] of Object.entries(syntxKlingExpected)) {
  for (const [duration, expectedUnits] of Object.entries(durations)) {
    const result = calc.calculateSelection(pricing, settings, 'syntx-kling', variantId, Number(duration));
    assert.ok(Math.abs(result.units - expectedUnits) < 1e-9, `SYNTX Kling ${variantId} / ${duration} сек`);
  }
}

const syntxKlingImageExpected = {
  'i2v-15-720': { 5: 6, 10: 12 },
  'i2v-21-1080': { 5: 21, 10: 42 },
  'i2v-21-master-1080': { 5: 59, 10: 118 },
  'i2v-25-turbo-1080': { 5: 17, 10: 34 },
  'i2v-26-720': { 5: 14, 10: 28 },
  'i2v-30-1080': { 3: 15, 10: 50, 15: 75 },
  'i2v-30-4k': { 3: 45, 10: 150, 15: 225 },
  'i2v-30-turbo-720': { 3: 15, 10: 50, 15: 75 }
};
for (const [variantId, durations] of Object.entries(syntxKlingImageExpected)) {
  for (const [duration, expectedUnits] of Object.entries(durations)) {
    const result = calc.calculateSelection(pricing, settings, 'syntx-kling', variantId, Number(duration));
    assert.ok(Math.abs(result.units - expectedUnits) < 1e-9, `SYNTX Kling Image to Video ${variantId} / ${duration} сек`);
  }
}

const syntxSeedanceLegacyExpected = {
  '10-pro-480': { 5: 7.5, 10: 15 },
  '10-pro-720': { 5: 11, 10: 22 },
  '10-pro-1080': { 5: 35, 10: 70 },
  '10-pro-fast-480': { 5: 6, 10: 12, 12: 14.4 },
  '10-pro-fast-720': { 5: 10, 10: 20, 12: 24 },
  '10-pro-fast-1080': { 5: 24, 10: 48, 12: 57.6 },
  '15-pro-720': { 5: 7.5, 10: 15, 12: 18 }
};
for (const [variantId, durations] of Object.entries(syntxSeedanceLegacyExpected)) {
  for (const [duration, expectedUnits] of Object.entries(durations)) {
    const result = calc.calculateSelection(pricing, settings, 'syntx-seedance', variantId, Number(duration));
    assert.ok(Math.abs(result.units - expectedUnits) < 1e-9, `SYNTX Seedance ${variantId} / ${duration} сек`);
  }
}

for (const [modelId, variantIds] of Object.entries({
  'syntx-kling': ['t2v'],
  'syntx-seedance': ['10-fast-old', '10-pro-old', '15-pro']
})) {
  const model = pricing.models.find(item => item.id === modelId);
  for (const variantId of variantIds) {
    assert.ok(model?.variants.some(item => item.id === variantId), `${modelId} сохраняет архивный вариант ${variantId}`);
  }
}

const syntxVeoOmniFlashExpected = {
  'omni-flash-11-video-360': { 8: 18 },
  'omni-flash-11-video-720': { 8: 36 },
  'omni-flash-11-video-1080': { 8: 45 },
  'omni-flash-11-video-4k': { 8: 105 },
  'omni-flash-11-photo-360': { 8: 13 },
  'omni-flash-11-photo-720': { 8: 21 },
  'omni-flash-11-photo-1080': { 8: 26 },
  'omni-flash-11-photo-4k': { 8: 86 },
  'omni-flash-11-keyframes-360': { 10: 15 },
  'omni-flash-11-keyframes-720': { 10: 24 },
  'omni-flash-11-keyframes-1080': { 10: 29 },
  'omni-flash-11-keyframes-4k': { 10: 89 }
};
for (const [variantId, durations] of Object.entries(syntxVeoOmniFlashExpected)) {
  for (const [duration, expectedUnits] of Object.entries(durations)) {
    const result = calc.calculateSelection(pricing, settings, 'syntx-veo', variantId, Number(duration));
    assert.equal(result.units, expectedUnits, `SYNTX Veo Omni Flash 1.1 ${variantId} / ${duration} сек`);
  }
}

const project = calc.calculateProject([
  { rub: 100, qty: 6, generationsPerVideo: 3 }
], { laborPerVideoRub: 250 });
assert.equal(project.base, 600);
assert.equal(project.reserve, 1200);
assert.equal(project.estimateCost, 1800);
assert.equal(project.plannedGenerations, 6);
assert.equal(project.extraGenerations, 12);
assert.equal(project.totalGenerations, 18);
assert.equal(project.readyVideos, 6);
assert.equal(project.laborCost, 1500);
assert.equal(project.quotedPrice, 3300);

const customPrice = calc.calculateProject([
  { rub: 100, qty: 6, generationsPerVideo: 3 }
], { laborPerVideoRub: 250, priceMode: 'custom', customQuotedPrice: 3333, priceRounding: 'up' });
assert.equal(customPrice.calculatedPrice, 3300);
assert.equal(customPrice.priceBeforeRounding, 3333);
assert.equal(customPrice.quotedPrice, 3400);
assert.equal(customPrice.actualProfit, 3400);

const roundedDown = calc.calculateProject([
  { rub: 100, qty: 1, generationsPerVideo: 1 }
], { laborPerVideoRub: 250, priceRounding: 'down' });
assert.equal(roundedDown.quotedPrice, 300);

const savedEstimate = [{rub:80,qty:2,generationsPerVideo:3}];
const recorded = [{rub:430},{rub:65}];
const fixed = {priceMode:'fixed', customQuotedPrice:483, priceRounding:'up', laborPerVideoRub:1000,
  includeImages:true, imageUnitRub:5, plannedImages:3, actualImages:2};
const job = calc.calculateProject(savedEstimate,fixed,recorded);
assert.equal(job.estimateCost,495);
assert.equal(job.quotedPrice,483);
assert.equal(job.plannedProfit,-12);
assert.equal(job.actualCost,505);
assert.equal(job.actualProfit,-22);
const personal = calc.calculateProject(savedEstimate,{...fixed,costOnly:true},recorded);
assert.equal(personal.actualCost,505);
assert.equal(personal.estimateCost,0);
for (const key of ['quotedPrice','actualProfit','plannedProfit','variance']) assert.equal(personal[key],null,key);
assert.deepEqual(calc.calculateProject(savedEstimate,fixed,recorded),job);
assert.equal(calc.calculateProject([],{...fixed,customQuotedPrice:0},recorded).actualProfit,null);
assert.equal(calc.calculateProject([],{priceMode:'fixed',customQuotedPrice:700},recorded).actualProfit,205);
console.log('calculator tests OK');
