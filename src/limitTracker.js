const createInitialState = (plan, trackingMethod) => ({
  plan,                 // 'Pro / Web' | 'Plus / Web' | 'Advanced / Web'
  trackingMethod,       // 'network+dom' | 'sse+usage' | 'session+dom'
  remaining: null,      // Sayısal kalan hak (bilinmiyorsa null)
  limitTotal: null,     // Biliniyorsa pencere toplam hakkı
  usedPercent: null,    // Yüzdelik kullanım (0-100)
  usedSession: 0,       // Sunucu açıldığından beri atılan mesaj sayısı
  resetAt: null,        // ISO-8601 formatında sıfırlanma zamanı
  status: 'ready',      // 'ready' | 'warning' | 'rate_limited'
  note: 'Hazır',
  lastUpdated: null,
});

const limits = {
  claude: createInitialState('Web Subscription', 'network+dom'),
  chatgpt: createInitialState('Web Subscription', 'sse+usage'),
  gemini: createInitialState('Web Subscription', 'session+dom'),
};

/**
 * Sıfırlanma saati geçmişse kilitli durumu otomatik sıfırlar
 */
function checkAutoReset(provider) {
  const item = limits[provider];
  if (!item || !item.resetAt) return;

  const resetTime = Date.parse(item.resetAt);
  if (!Number.isNaN(resetTime) && Date.now() >= resetTime) {
    item.status = 'ready';
    item.remaining = null;
    item.usedPercent = 0;
    item.note = 'Kota penceresi sıfırlandı';
  }
}

export function updateLimit(provider, patch) {
  if (!limits[provider]) return;
  checkAutoReset(provider);

  const current = limits[provider];
  const next = { ...current, ...patch, lastUpdated: new Date().toISOString() };

  // Kalan hak 3 veya altına düştüyse otomatik 'warning' durumuna çek
  if (typeof next.remaining === 'number') {
    if (next.remaining <= 0) {
      next.status = 'rate_limited';
    } else if (next.remaining <= 3 && next.status !== 'rate_limited') {
      next.status = 'warning';
    }
  }

  limits[provider] = next;
}

export function incrementUsage(provider) {
  if (!limits[provider]) return;
  checkAutoReset(provider);

  limits[provider].usedSession += 1;
  limits[provider].lastUpdated = new Date().toISOString();
}

export function resetSessionCounters() {
  for (const key of Object.keys(limits)) {
    limits[key].usedSession = 0;
  }
}

export function getLimits() {
  for (const key of Object.keys(limits)) {
    checkAutoReset(key);
  }

  const totalSessionMessages = Object.values(limits).reduce(
    (sum, item) => sum + item.usedSession,
    0
  );

  const availableProviders = Object.entries(limits)
    .filter(([, v]) => v.status !== 'rate_limited')
    .map(([k]) => k);

  return {
    timestamp: new Date().toISOString(),
    summary: {
      totalSessionMessages,
      availableProviders,
      recommendedProvider: availableProviders[0] || null,
    },
    providers: limits,
  };
}