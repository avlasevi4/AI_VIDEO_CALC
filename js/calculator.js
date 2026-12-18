(function () {
  'use strict';

  function safeNumber(value, fallback = 0) {
    const n = Number(String(value ?? '').replace(',', '.'));
    return Number.isFinite(n) ? n : fallback;
  }

  function unitPriceRub(providerId, settings, pricing) {
    const provider = pricing.providers[providerId];
    if (!provider) throw new Error('Неизвестный провайдер');

    if (providerId === 'kling') {
      const usd = safeNumber(settings.klingPackageUsd, provider.package.price);
      const units = Math.max(1, safeNumber(settings.klingPackageCredits, provider.package.units));
      return (usd / units) * safeNumber(settings.usdRub, 75.05);
    }

    if (providerId === 'syntex') {
      const rub = safeNumber(settings.syntexPackageRub, provider.package.price);
      const units = Math.max(1, safeNumber(settings.syntexPackageTokens, provider.package.units));
      return rub / units;
    }

    if (providerId === 'dreamina') {
      const usd = safeNumber(settings.dreaminaPackageUsd, provider.package.price);
      const units = Math.max(1, safeNumber(settings.dreaminaPackageTokens, provider.package.units));
      return (usd / units) * safeNumber(settings.usdRub, 75.05);
    }

    if (providerId === 'dreamina-plus') {
      return safeNumber(provider.package.price, 100) / Math.max(1, safeNumber(provider.package.units, 10500));
    }

    if (provider.custom) {
      const direct = safeNumber(provider.unitPriceRub, 0);
      if (direct > 0) return direct;
      return safeNumber(provider.package?.price, 0) / Math.max(1, safeNumber(provider.package?.units, 1));
    }

    throw new Error('Не поддерживается цена единицы провайдера');
  }

  function billableUnits(billing, duration, manualUnits) {
    const d = safeNumber(duration, 5);
    switch (billing.type) {
      case 'rate_per_second':
        {
          const units = safeNumber(billing.unitsPerSecond) * d;
          if (billing.roundDigits == null) return units;
          const precision = Math.max(0, Math.min(4, Math.round(safeNumber(billing.roundDigits, 1))));
          const factor = 10 ** precision;
          return Math.round((units + Number.EPSILON) * factor) / factor;
        }
      case 'duration_table': {
        const key = String(d);
        if (!(key in billing.unitsByDuration)) throw new Error('Для этой длительности нет тарифа');
        return safeNumber(billing.unitsByDuration[key]);
      }
      case 'duration_curve': {
        const points = Object.entries(billing.unitsByDuration || {})
          .map(([seconds, units]) => [safeNumber(seconds), safeNumber(units)])
          .filter(([seconds, units]) => seconds > 0 && (units > 0 || (billing.cli && units === 0)))
          .sort((a, b) => a[0] - b[0]);
        const exact = points.find(([seconds]) => seconds === d);
        if (exact) return exact[1];
        const lower = [...points].reverse().find(([seconds]) => seconds < d);
        const upper = points.find(([seconds]) => seconds > d);
        if (!lower || !upper) throw new Error('Для этой длительности нет тарифа');
        const interpolated = lower[1] + ((d - lower[0]) / (upper[0] - lower[0])) * (upper[1] - lower[1]);
        const precision = Math.max(0, Math.min(4, Math.round(safeNumber(billing.roundDigits, 1))));
        const factor = 10 ** precision;
        return Math.round((interpolated + Number.EPSILON) * factor) / factor;
      }
      case 'fixed_generation':
        return safeNumber(billing.units);
      case 'manual_required': {
        const units = safeNumber(manualUnits, 0);
        if (!(units > 0)) throw new Error('Для этой модели тариф пока не внесён. Укажите расход токенов за выбранную генерацию.');
        return units;
      }
      default:
        throw new Error('Неизвестный тип биллинга: ' + billing.type);
    }
  }

  function calculateSelection(pricing, settings, modelId, variantId, duration, manualUnits) {
    const model = pricing.models.find(m => m.id === modelId);
    if (!model) throw new Error('Модель не найдена');
    const selected = model.variants.find(v => v.id === variantId);
    if (!selected && String(variantId).startsWith('cli-')) throw Error('Для этой позиции нужен локальный снимок Dreamina');
    const variant = selected || model.variants[0];
    const tariffKey = `${model.id}::${variant.id}`;
    const storedTariff = settings.manualTokenTariffs?.[tariffKey];
    const manualTokensPerSecond = Math.max(0, safeNumber(typeof storedTariff === 'object' ? storedTariff?.unitsPerSecond : storedTariff, 0));
    const normalizedDuration = safeNumber(duration, 5);
    const inherited = variant.alias && settings.manualTokenTariffs?.[model.id+'::'+variant.alias];
    const manualDurationUnits = Math.max(0, safeNumber(storedTariff?.unitsByDuration?.[String(normalizedDuration)]
      ?? inherited?.unitsByDuration?.[String(normalizedDuration)], 0));
    if (manualDurationUnits > 0) {
      const unitRub = unitPriceRub(model.provider, settings, pricing);
      return {
        model,
        variant,
        duration: normalizedDuration,
        units: manualDurationUnits,
        unitRub,
        rub: manualDurationUnits * unitRub,
        usd: null,
        manualUnits: safeNumber(manualUnits, 0),
        pricingMode: 'manual_duration_override'
      };
    }
    if ((variant.billing.type === 'manual_required' || variant.billing.cli || variant.billing.localQuote) && manualTokensPerSecond > 0) {
      const units = manualTokensPerSecond * normalizedDuration;
      const unitRub = unitPriceRub(model.provider, settings, pricing);
      const rub = units * unitRub;
      return {
        model,
        variant,
        duration: normalizedDuration,
        units,
        unitRub,
        rub,
        usd: null,
        manualUnits: safeNumber(manualUnits, 0),
        pricingMode: 'manual_tokens_per_second',
        manualTokensPerSecond
      };
    }
    const quote = variant.billing.cli ? variant.billing : variant.billing.localQuote;
    let units, quoteNote = '', quoteStatus = '';
    if (quote && quote.type !== 'manual_required') {
      const exact = quote.confirmedDurations.includes(normalizedDuration);
      const failed = quote.failedDurations.includes(normalizedDuration);
      if (!Number.isInteger(normalizedDuration) || normalizedDuration < quote.durationRange.min || normalizedDuration > quote.durationRange.max) {
        throw Error('Длительность вне диапазона выбранного тарифа');
      }
      try {
        if (!exact && (failed || quote.confirmedDurations.some(d=>quote.unitsByDuration[d]===0))) throw Error('Цена неизвестна для этой длительности');
        units = billableUnits(quote, normalizedDuration, manualUnits);
        quoteStatus = exact ? 'exact' : 'estimate';
        const date = quote.quoteDates[normalizedDuration]?.slice(0,10);
        quoteNote = exact ? (failed ? 'Прошлая оценка' : 'Оценка') + ' Dreamina · ' + date :
          'Расчётная цена · интерполяция между оценками Dreamina';
        if (quote.estimatedInput) quoteNote = 'Расчётная цена по суммарной длине входных видео и результата';
        if (quote.published) {
          quoteStatus = 'estimate';
          quoteNote = 'Базовая ставка Dreamina · ' + (quote.tariffDate || '15.12.2026');
          if (quote.estimatedInput) quoteNote += ' · расчёт по сумме входных секунд';
        }
        quoteNote += ' · 16:9 · 1 результат';
      } catch (e) {
        if (variant.billing.cli) throw e;
        units = billableUnits(variant.billing, duration, manualUnits);
        quoteNote = 'Цена CLI неизвестна · прежний тариф';
      }
    } else units = billableUnits(variant.billing, duration, manualUnits);
    const unitRub = unitPriceRub(model.provider, settings, pricing);
    const rub = units * unitRub;
    const usd = ['kling', 'dreamina'].includes(model.provider) ? rub / safeNumber(settings.usdRub, 75.05) : null;
    const calculationNote = variant.billing.estimatedDurations?.includes(normalizedDuration)
      ? (variant.billing.estimatedNote || 'Предварительная цена: точный тариф для 3–4 секунд пока не указан.')
      : Array.isArray(variant.billing.confirmedDurations) && !variant.billing.confirmedDurations.includes(normalizedDuration)
        ? 'Расчётная цена: интерполяция между контрольными длительностями.'
        : '';
    const notes = quoteNote || [calculationNote, variant.billing.pricingNote].filter(Boolean).join(' ');
    return { model, variant, duration: normalizedDuration, units, unitRub, rub, usd, manualUnits: safeNumber(manualUnits, 0), pricingMode: 'provider_units', ...(quoteStatus ? {quoteStatus} : {}), ...(notes ? {calculationNote: notes} : {}) };
  }

  function calculateProject(items, meta = {}, actualItems = []) {
    const normalized = items.map(item => ({
      ...item,
      qty: Math.max(1, Math.round(safeNumber(item.qty, 1))),
      generationsPerVideo: Math.max(1, Math.min(30, Math.round(safeNumber(item.generationsPerVideo ?? item.extraQty, 1)))),
      rub: Math.max(0, safeNumber(item.rub, 0))
    }));

    const base = normalized.reduce((sum, item) => sum + item.rub * item.qty, 0);
    const plannedGenerations = normalized.reduce((sum, item) => sum + item.qty, 0);
    const extraGenerations = normalized.reduce((sum, item) => sum + item.qty * (item.generationsPerVideo - 1), 0);
    const totalGenerations = normalized.reduce((sum, item) => sum + item.qty * item.generationsPerVideo, 0);
    const reserve = normalized.reduce((sum, item) => sum + item.rub * item.qty * (item.generationsPerVideo - 1), 0);

    const includeImages = Boolean(meta.includeImages);
    const plannedImages = includeImages ? Math.max(0, Math.round(safeNumber(meta.plannedImages, 0))) : 0;
    const actualImages = includeImages ? Math.max(0, Math.round(safeNumber(meta.actualImages, 0))) : 0;
    const imageUnitRub = Math.max(0, safeNumber(meta.imageUnitRub, 5));
    const plannedImageCost = plannedImages * imageUnitRub;
    const actualImageCost = actualImages * imageUnitRub;

    const videoEstimate = base + reserve;
    const estimateCost = videoEstimate + plannedImageCost;
    const readyVideos = plannedGenerations;
    const laborPerVideoRub = Math.max(0, safeNumber(meta.laborPerVideoRub, 250));
    const laborCost = readyVideos * laborPerVideoRub;
    const calculatedPrice = estimateCost + laborCost;
    const priceMode = meta.priceMode === 'custom' ? 'custom' : 'calculated';
    const customQuotedPrice = Math.max(0, safeNumber(meta.customQuotedPrice, 0));
    const priceBeforeRounding = priceMode === 'custom' && customQuotedPrice > 0 ? customQuotedPrice : calculatedPrice;
    const priceRounding = ['up', 'down'].includes(meta.priceRounding) ? meta.priceRounding : 'none';
    const quotedPrice = priceRounding === 'up'
      ? Math.ceil(priceBeforeRounding / 100) * 100
      : priceRounding === 'down'
        ? Math.floor(priceBeforeRounding / 100) * 100
        : priceBeforeRounding;

    const actualVideoCost = actualItems.reduce((sum, item) => sum + Math.max(0, safeNumber(item.rub, 0)), 0);
    const actualVideoGenerations = actualItems.length;
    const actualCost = actualVideoCost + actualImageCost;
    const variance = actualCost - estimateCost;
    const actualProfit = quotedPrice - actualCost;

    return {
      base,
      reserve,
      videoEstimate,
      estimateCost,
      plannedGenerations,
      extraGenerations,
      totalGenerations,
      includeImages,
      plannedImages,
      actualImages,
      imageUnitRub,
      plannedImageCost,
      actualImageCost,
      readyVideos,
      laborPerVideoRub,
      laborCost,
      calculatedPrice,
      priceMode,
      customQuotedPrice,
      priceBeforeRounding,
      priceRounding,
      quotedPrice,
      actualVideoCost,
      actualVideoGenerations,
      actualCost,
      variance,
      plannedProfit: laborCost,
      actualProfit
    };
  }

  function aggregateComparisons(items, estimate, compareItem) {
    const source = Array.isArray(items) ? items : [];
    let rub = 0;
    let units = 0;
    let compared = 0;
    let missing = 0;

    source.forEach(item => {
      const quantity = estimate
        ? Math.max(1, safeNumber(item.qty, 1)) * Math.max(1, safeNumber(item.generationsPerVideo, 1))
        : 1;
      const result = compareItem(item, quantity);
      if (!result || result.error) {
        missing += 1;
        return;
      }
      rub += Math.max(0, safeNumber(result.rub, 0));
      units += Math.max(0, safeNumber(result.units, 0));
      compared += 1;
    });

    return { rub, units, compared, missing, total: source.length };
  }

  window.AIVideoCalculator = { safeNumber, unitPriceRub, billableUnits, calculateSelection, calculateProject, aggregateComparisons };
})();
