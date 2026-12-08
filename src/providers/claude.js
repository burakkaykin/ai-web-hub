import { BaseProvider } from './baseProvider.js';
import { updateLimit } from '../limitTracker.js';

export class ClaudeProvider extends BaseProvider {
  constructor() {
    super('claude', 'https://claude.ai/new');
  }

  async sendPrompt(prompt) {
    const inputSelector = 'div[contenteditable="true"].ProseMirror, div[contenteditable="true"]';
    const sendBtnSelector = 'button[aria-label="Send message"], button[aria-label="Mesaj gönder"]';

    let networkReply = '';
    let isStreamDone = false;
    let lastActivityTime = Date.now(); // Düşünme veya metin akışı oldukça güncellenir

    const responseListener = async (response) => {
      const url = response.url();
      if (url.includes('/completion') && response.request().method() === 'POST') {
        lastActivityTime = Date.now(); // İstek yanıt vermeye başladı
        try {
          const rawBuffer = await response.body();
          const body = rawBuffer.toString('utf-8');
          const lines = body.split(/\r?\n/);

          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr || jsonStr === '[DONE]') continue;

            try {
              const parsed = JSON.parse(jsonStr);

              // Düşünme (thinking_delta), metin (text_delta) veya blok başlangıcı geldiğinde süreyi sıfırla
              if (
                parsed.type === 'content_block_start' ||
                parsed.type === 'content_block_delta' ||
                parsed.type === 'ping'
              ) {
                lastActivityTime = Date.now();
              }

              // 1. Aktif model adını yakala (örn: claude-sonnet-5-5)
              if (parsed.type === 'message_start' && parsed.message?.model) {
                updateLimit('claude', { activeModel: parsed.message.model });
              }

              // 2. Yanıt metni parçalarını birleştir (UTF-8) - Sadece gerçek yanıtı al, thinking_delta'yı karıştırma
              if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
                networkReply += parsed.delta.text;
              }

              // 3. Gerçek message_limit verisini ayrıştır (5h, 7d ve resolved)
              if (parsed.type === 'message_limit' && parsed.message_limit) {
                const ml = parsed.message_limit;
                const win5h = ml.windows?.['5h'];
                const win7d = ml.windows?.['7d'];
                const resolvedLimit = ml.resolved?.limit;

                // Yüzdelik kullanım (0-100 arası tam sayı)
                const usedPct =
                  typeof resolvedLimit?.percent === 'number'
                    ? resolvedLimit.percent
                    : typeof win5h?.utilization === 'number'
                    ? Math.round(win5h.utilization * 100)
                    : 0;

                const resetIso =
                  resolvedLimit?.resets_at ||
                  (win5h?.resets_at ? new Date(win5h.resets_at * 1000).toISOString() : null);

                const isLimited =
                  ml.type !== 'within_limit' || win5h?.status !== 'within_limit';

                updateLimit('claude', {
                  remaining: typeof ml.remaining === 'number' ? ml.remaining : Math.max(0, 100 - usedPct),
                  limitTotal: 100,
                  usedPercent: usedPct,
                  resetAt: resetIso,
                  status: isLimited ? 'rate_limited' : usedPct >= 85 ? 'warning' : 'ready',
                  windows: {
                    fiveHour: win5h
                      ? {
                          usedPercent: Math.round((win5h.utilization || 0) * 100),
                          resetAt: new Date(win5h.resets_at * 1000).toISOString(),
                          status: win5h.status,
                        }
                      : null,
                    sevenDay: win7d
                      ? {
                          usedPercent: Math.round((win7d.utilization || 0) * 100),
                          resetAt: new Date(win7d.resets_at * 1000).toISOString(),
                          status: win7d.status,
                        }
                      : null,
                  },
                  note: `5s kullanım: %${usedPct} | 7g kullanım: %${Math.round((win7d?.utilization || 0) * 100)}`,
                });
              }

              if (parsed.type === 'message_stop') {
                isStreamDone = true;
              }
            } catch {}
          }
        } catch {}
      }
    };

    this.page.on('response', responseListener);

    try {
      await this.humanType(inputSelector, prompt);

      const sendBtn = this.page.locator(sendBtnSelector).first();
      if (await sendBtn.isVisible().catch(() => false)) {
        await sendBtn.click();
      } else {
        await this.page.keyboard.press('Enter');
      }

      const startTime = Date.now();
      const maxTotalWaitMs = 600000; // Toplam maksimum bekleme: 10 dakika
      const idleTimeoutMs = 90000;   // Hiçbir aktivite/thinking yoksa bekleme sınırı: 90 saniye
      lastActivityTime = Date.now();

      while (!isStreamDone && Date.now() - startTime < maxTotalWaitMs) {
        // Ekranda "Stop response" butonu veya thinking bloğu hâlâ görünüyorsa aktivite saatini canlı tut
        const isStillWorking = await this.page.evaluate(() => {
          const stopBtn = document.querySelector(
            'button[aria-label="Stop response"], button[aria-label="Yanıtı durdur"]'
          );
          const thinkingBlock = document.querySelector(
            '[data-testid="thinking-block"], .font-claude-thought, div[class*="thought"]'
          );
          return Boolean(
            (stopBtn && stopBtn.offsetParent !== null) ||
            (thinkingBlock && thinkingBlock.offsetParent !== null)
          );
        }).catch(() => false);

        if (isStillWorking) {
          lastActivityTime = Date.now();
        }

        // Eğer ekranda hiçbir hareket yoksa ve ağdan veri gelmiyorsa 90 sn sonra kes
        if (Date.now() - lastActivityTime > idleTimeoutMs) {
          break;
        }

        await this.page.waitForTimeout(500);
      }

      if (networkReply.trim().length > 0) {
        return networkReply.trim();
      }

      throw new Error('Claude yanıtı yakalanamadı.');
    } finally {
      this.page.off('response', responseListener);
    }
  }
}