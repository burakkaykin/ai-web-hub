import { BaseProvider } from './baseProvider.js';
import { updateLimit } from '../limitTracker.js';

export class ChatGPTProvider extends BaseProvider {
  constructor() {
    super('chatgpt', 'https://chatgpt.com');
  }

  async init(options = {}) {
    await super.init(options);
    await this.installStreamHook();
  }

  async installStreamHook() {
    await this.page.addInitScript(() => {
      window.__GPT_STREAM__ = { text: '', done: false, limits: null, lastPacketAt: 0 };

      function processLine(rawLine) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) return;
        const payload = line.slice(5).trim();
        if (!payload) return;

        window.__GPT_STREAM__.lastPacketAt = Date.now();

        if (payload === '[DONE]') {
          window.__GPT_STREAM__.done = true;
          return;
        }

        try {
          const parsed = JSON.parse(payload);

          // 1. İlk assistant mesajını yakala
          const msg = parsed.v?.message;
          if (msg?.author?.role === 'assistant' && msg?.content?.content_type === 'text') {
            const parts = msg.content.parts;
            if (Array.isArray(parts) && parts.join('').length > 0) {
              window.__GPT_STREAM__.text = parts.join('');
            }
          }

          // 2. Patch adımlarını birleştir
          const patches = Array.isArray(parsed.v)
            ? parsed.v
            : parsed.o === 'append'
            ? [parsed]
            : [];

          for (const patch of patches) {
            if (
              patch.p === '/message/content/parts/0' &&
              patch.o === 'append' &&
              typeof patch.v === 'string'
            ) {
              window.__GPT_STREAM__.text += patch.v;
            }
          }

          // 3. Limit bilgisini yakala
          if (parsed.type === 'conversation_detail_metadata' && Array.isArray(parsed.limits_progress)) {
            window.__GPT_STREAM__.limits = parsed.limits_progress;
          }
        } catch {}
      }

      // HTTP Fetch Kancası
      const origFetch = window.fetch;
      window.fetch = async (...args) => {
        const res = await origFetch(...args);
        const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
        if (url.includes('conversation')) {
          const clone = res.clone();
          const reader = clone.body?.getReader();
          if (reader) {
            const decoder = new TextDecoder('utf-8');
            (async () => {
              let buffer = '';
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split(/\r?\n/);
                buffer = lines.pop() || '';
                for (const l of lines) processLine(l);
              }
              if (buffer) processLine(buffer);
            })();
          }
        }
        return res;
      };

      // WebSocket Kancası
      const OrigWS = window.WebSocket;
      window.WebSocket = function (...args) {
        const ws = new OrigWS(...args);
        ws.addEventListener('message', (event) => {
          if (typeof event.data === 'string') {
            const lines = event.data.split(/\r?\n/);
            for (const l of lines) processLine(l);
          }
        });
        return ws;
      };
      window.WebSocket.prototype = OrigWS.prototype;
    });

    await this.page.reload({ waitUntil: 'domcontentloaded' });
  }

  async sendPrompt(prompt) {
    const inputSelector = 'div#prompt-textarea[contenteditable="true"], div.ProseMirror[contenteditable="true"]';
    const sendBtnSelector = 'button[data-testid="send-button"]';

    await this.page.evaluate(() => {
      window.__GPT_STREAM__ = { text: '', done: false, limits: null, lastPacketAt: 0 };
    });

    // Ortak BaseProvider.humanType metodunu kullanır (uzun bağlamları 0.3 sn'de yapıştırır)
    await this.humanType(inputSelector, prompt);

    const sendBtn = this.page.locator(sendBtnSelector).first();
    if (await sendBtn.isVisible().catch(() => false)) {
      await sendBtn.click();
    } else {
      await this.page.keyboard.press('Enter');
    }

    const startTime = Date.now();
    const maxTotalWaitMs = 600000; // Maksimum toplam bekleme: 10 dakika
    const idleTimeoutMs = 90000;   // Hiçbir paket veya thinking aktivitesi yoksa bekleme sınırı: 90 sn
    let lastActivityTime = Date.now();
    let result = { text: '', done: false, limits: null, lastPacketAt: 0 };

    while (Date.now() - startTime < maxTotalWaitMs) {
      const state = await this.page.evaluate(() => {
        const stream = window.__GPT_STREAM__;
        const stopBtn = document.querySelector(
          'button[data-testid="stop-button"], button[aria-label="Stop streaming"], button[aria-label="Akışı durdur"]'
        );
        const thinkingEl = document.querySelector(
          '[data-testid="reasoning-block"], .result-thinking, div[class*="thinking"]'
        );
        const isGenerating = Boolean(stopBtn && stopBtn.offsetParent !== null);
        const isThinking = Boolean(thinkingEl && thinkingEl.offsetParent !== null);

        return { stream, isGenerating, isThinking };
      }).catch(() => null);

      if (state) {
        result = state.stream;

        // Ağ paketi geldiyse, durdur butonu açıksa veya model "Thinking" aşamasındaysa süreyi sıfırla
        if (result.lastPacketAt > lastActivityTime) {
          lastActivityTime = result.lastPacketAt;
        }
        if (state.isGenerating || state.isThinking) {
          lastActivityTime = Date.now();
        }

        const idleMs = result.lastPacketAt ? Date.now() - result.lastPacketAt : 0;

        // [DONE] sinyali geldiyse ve metin doluysa tamamlandı
        if (result.done && result.text.trim().length > 0) break;

        // Düşünme/üretme bittiyse, metin varsa ve 2.5 sn boyunca yeni paket gelmediyse tamamlandı
        if (!state.isGenerating && !state.isThinking && result.text.trim().length > 0 && idleMs > 2500) {
          break;
        }
      }

      // Hem ağ hem DOM tamamen hareketsiz kaldıysa 90 sn sonra döngüyü sonlandır
      if (Date.now() - lastActivityTime > idleTimeoutMs) {
        break;
      }

      await this.page.waitForTimeout(300);
    }

    if (Array.isArray(result.limits) && result.limits[0]) {
      const lim = result.limits[0];
      updateLimit('chatgpt', {
        remaining: lim.remaining,
        resetAt: lim.reset_after,
        status: lim.remaining <= 2 ? 'warning' : 'ready',
        note: `${lim.feature_name}: ${lim.remaining} hak kaldı`,
      });
    }

    if (result.text.trim().length > 0) {
      return result.text.trim();
    }

    throw new Error('ChatGPT yanıtı yakalanamadı.');
  }
}