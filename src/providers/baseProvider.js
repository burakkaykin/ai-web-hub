import { chromium } from 'playwright-extra';
import stealth from 'puppeteer-extra-plugin-stealth';
import path from 'path';
import { updateLimit } from '../limitTracker.js';

chromium.use(stealth());

export class BaseProvider {
  constructor(name, url) {
    this.name = name;
    this.url = url;
    this.context = null;
    this.page = null;
    this.isBusy = false;
  }

  async init() {
    const profilePath = path.resolve(`./profiles/${this.name}`);

    this.context = await chromium.launchPersistentContext(profilePath, {
      headless: false, // Cloudflare'i sorunsuz geçmek için her zaman tam tarayıcı
      channel: 'chrome',
      viewport: { width: 1280, height: 800 },
      args: [
        '--disable-blink-features=AutomationControlled',
      ],
    });

    this.page = this.context.pages()[0] || await this.context.newPage();
    this.page.setDefaultTimeout(300000);           // 5 dakika
    this.page.setDefaultNavigationTimeout(120000); // 2 dakika
    this.attachNetworkInterceptor();
    await this.page.goto(this.url, { waitUntil: 'domcontentloaded' });
  }

  /**
   * Ortak ağ dinleyici:
   * - HTTP 429 hız sınırını yakalar
   * - ChatGPT /usage verisini okur
   * - Gemini kota hatalarını yakalar
   * (Claude kendi limitini claude.js içindeki SSE akışından okur)
   */
  attachNetworkInterceptor() {
    this.page.on('response', async (response) => {
      const url = response.url();
      const status = response.status();

      // 1. Genel HTTP 429 kontrolü
      if (status === 429) {
        updateLimit(this.name, {
          status: 'rate_limited',
          remaining: 0,
          note: 'HTTP 429: Hız sınırına ulaşıldı',
        });
        return;
      }

      // 2. ChatGPT /usage endpoint'inden genel plan ve kullanım yüzdesini al
      if (this.name === 'chatgpt' && url.includes('/usage')) {
        try {
          const buf = await response.body();
          const usage = JSON.parse(buf.toString('utf-8'));
          const primary = usage.rate_limit?.primary_window;

          updateLimit('chatgpt', {
            plan: usage.plan_type || 'free',
            usedPercent: primary?.used_percent ?? 0,
            resetAt: primary?.reset_at
              ? new Date(primary.reset_at * 1000).toISOString()
              : null,
            status: usage.rate_limit?.limit_reached ? 'rate_limited' : 'ready',
            note: `Plan: ${usage.plan_type || 'web'} (%${primary?.used_percent ?? 0} kullanım)`,
          });
        } catch {}
      }

      // 3. Gemini kota hatası kontrolü
      if (this.name === 'gemini' && url.includes('StreamGenerate')) {
        try {
          const buf = await response.body();
          const text = buf.toString('utf-8');
          if (text.includes('RESOURCE_EXHAUSTED')) {
            updateLimit('gemini', {
              status: 'rate_limited',
              remaining: 0,
              note: 'Gemini kota sınırı doldu',
            });
          } else {
            updateLimit('gemini', {
              status: 'ready',
              note: 'Yanıt akışı sağlıklı',
            });
          }
        } catch {}
      }
    });
  }
  /**
   * Mevcut koduna eklenecek yeni metod (diğer metodlarını silme)
   */
  async waitForResponseComplete({
    maxTotalWaitMs = 600000, // 10 dakika tavan süre
    idleTimeoutMs = 60000,   // Ekranda hiçbir hareket yoksa 60 sn bekle
    stopButtonSelectors = [],
    thinkingSelectors = [],
    responseContainerSelector
  }) {
    const startTime = Date.now();
    let lastActivityTime = Date.now();
    let lastTextLength = 0;

    await this.page.waitForTimeout(1500);

    while (Date.now() - startTime < maxTotalWaitMs) {
      const status = await this.page.evaluate(({ stopSels, thinkSels, respSel }) => {
        const isVisible = (sel) => {
          try {
            const el = document.querySelector(sel);
            return !!(el && (el.offsetParent !== null || el.getClientRects().length > 0));
          } catch {
            return false;
          }
        };

        const isGenerating = stopSels.some(isVisible);
        const isThinking = thinkSels.some(isVisible);
        const containers = document.querySelectorAll(respSel);
        const lastContainer = containers[containers.length - 1];
        const currentLength = lastContainer ? lastContainer.innerText.trim().length : 0;

        return { isGenerating, isThinking, currentLength };
      }, {
        stopSels: stopButtonSelectors,
        thinkSels: thinkingSelectors,
        respSel: responseContainerSelector
      });

      // Düşünme devam ediyorsa, durdur butonu açıksa veya yeni karakter geliyorsa timeout'u sıfırla
      if (status.isGenerating || status.isThinking || status.currentLength > lastTextLength) {
        lastActivityTime = Date.now();
        lastTextLength = status.currentLength;
      }

      // Üretim + thinking bittiyse ve en az 1 karakter metin oluştuysa çık
      if (!status.isGenerating && !status.isThinking && status.currentLength > 0) {
        await this.page.waitForTimeout(1500);
        break;
      }

      if (Date.now() - lastActivityTime > idleTimeoutMs) {
        throw new Error(`[${this.name}] ${idleTimeoutMs / 1000} saniyedir hareketsiz kaldı.`);
      }

      await this.page.waitForTimeout(1000);
    }
  }
  /**
   * Metin kutusuna odaklanır ve insan yazımı gibi metni girer
   */
  async humanType(selector, text) {
    try {
      const el = this.page.locator(selector).first();
      await el.waitFor({ state: 'visible', timeout: 15000 });
      await el.click();
      await this.page.waitForTimeout(150);

      // Editörde yarım kalmış eski metin varsa temizle
      await this.page.keyboard.press('Meta+A');
      await this.page.keyboard.press('Backspace');

      // Uzun bağlamı 0.2 sn'de yapıştır, son karakteri gerçek tuşla girip React/ProseMirror state'ini uyandır
      if (text.length > 1) {
        await this.page.keyboard.insertText(text.slice(0, -1));
      }
      await el.pressSequentially(text.slice(-1), { delay: 10 });
      await this.page.waitForTimeout(200);
    } catch (err) {
      const currentUrl = this.page.url();
      await this.page.screenshot({ path: `debug-${this.name}.png` }).catch(() => {});
      throw new Error(
        `${this.name} kutusu bulunamadı (Aktif URL: ${currentUrl}). Ekran görüntüsü debug-${this.name}.png olarak kaydedildi.`
      );
    }
  }

  /**
   * DOM tabanlı yanıtlar için (Gemini): Durdur butonu kaybolup metin 1.5 sn sabit kalana kadar bekler
   */
  async waitForResponseStability(responseSelector, stopButtonSelector, timeoutMs = 120000) {
    const startTime = Date.now();
    let lastText = '';
    let stableTicks = 0;

    await this.page.waitForTimeout(1500);

    while (Date.now() - startTime < timeoutMs) {
      const isGenerating = await this.page.locator(stopButtonSelector).isVisible().catch(() => false);
      const elements = await this.page.locator(responseSelector).all();
      const currentText = elements.length > 0
        ? (await elements[elements.length - 1].innerText()).trim()
        : '';

      if (!isGenerating && currentText.length > 0 && currentText === lastText) {
        stableTicks++;
        if (stableTicks >= 3) {
          return currentText;
        }
      } else {
        stableTicks = 0;
        lastText = currentText;
      }

      await this.page.waitForTimeout(500);
    }

    throw new Error(`${this.name} yanıt süresi zaman aşımına uğradı.`);
  }

  /**
   * Sayfa içindeki kota uyarı yazılarını tarar
   */
  async scanDomForLimitWarnings() {
    const bodyText = await this.page
      .evaluate(() => document.body.innerText.slice(0, 5000))
      .catch(() => '');

    if (
      this.name === 'chatgpt' &&
      /reached our limit|limit of messages|try again after/i.test(bodyText)
    ) {
      updateLimit('chatgpt', {
        status: 'rate_limited',
        remaining: 0,
        note: 'ChatGPT mesaj limiti doldu',
      });
    }

    if (
      this.name === 'gemini' &&
      /reached your limit|kotan[ıi]za ula[şs]t[ıi]n[ıi]z|try again later/i.test(bodyText)
    ) {
      updateLimit('gemini', {
        status: 'rate_limited',
        remaining: 0,
        note: 'Gemini mesaj limiti doldu',
      });
    }
  }

  async sendPrompt() {
    throw new Error('sendPrompt alt sınıfta tanımlanmalıdır.');
  }
}