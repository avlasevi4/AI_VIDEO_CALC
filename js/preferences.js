(function () {
  'use strict';
  function normalize(value = {}) {
    return {
      displayCurrency: value.displayCurrency === 'USD' ? 'USD' : 'RUB',
      showDreaminaPlus: value.showDreaminaPlus !== false
    };
  }
  function formatMoney(rub, settings = {}, maximumFractionDigits = 2) {
    const amount = Number(rub);
    const usd = normalize(settings).displayCurrency === 'USD';
    const market = Number(settings.usdRub);
    const rate = settings.financeVersion && window.AIVideoCalculator && market > 0 ? window.AIVideoCalculator.rates(settings).effectiveUsdRub : market;
    if (!Number.isFinite(amount) || (usd && (!Number.isFinite(rate) || rate <= 0))) return '—';
    const value = usd ? amount / rate : amount;
    return value.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits }) + (usd ? ' $' : ' ₽');
  }
  function showPrivateProvider(isOwner, settings) {
    return Boolean(isOwner) && normalize(settings).showDreaminaPlus;
  }
  window.AIVideoPreferences = Object.freeze({ normalize, formatMoney, showPrivateProvider });
})();
