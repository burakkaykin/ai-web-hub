import { BaseProvider } from './baseProvider.js';

export class GeminiProvider extends BaseProvider {
  constructor() {
    super('gemini', 'https://gemini.google.com/app');
  }

  async sendPrompt(prompt) {
    // Gemini'nin Angular rich-textarea editörü
    const inputSelector = 'rich-textarea div.ql-editor[contenteditable="true"], div[role="textbox"][contenteditable="true"]';
    const sendBtnSelector = 'button.send-button, button[aria-label*="Gönder"], button[aria-label*="Send"]';
    const stopBtnSelector = 'button[aria-label*="Durdur"], button[aria-label*="Stop"], mat-icon[fonticon="stop"], .stop-icon';
    const thinkingSelector = 'model-thoughts, .thought-panel, [data-test-id="thought-process"], button[aria-label*="Düşünce"], button[aria-label*="thinking"]';
    const responseSelector = 'model-response message-content, .model-response-text';

    // 1. Önceki yanıt ve düşünme bloğu sayısını kaydet
    const previousCount = await this.page.locator(responseSelector).count();
    const previousThoughtCount = await this.page.locator(thinkingSelector).count();

    // 2. Mesajı yaz ve gönder
    await this.humanType(inputSelector, prompt);

    const sendBtn = this.page.locator(sendBtnSelector).first();
    if (await sendBtn.isVisible().catch(() => false)) {
      await sendBtn.click();
    } else {
      await this.page.keyboard.press('Enter');
    }

    // 3. Yeni model-response balonunun VEYA düşünme (model-thoughts) panelinin DOM'a eklenmesini bekle (120 sn)
    await this.page.waitForFunction(
      ({ respSel, prevResp, thinkSel, prevThink }) =>
        document.querySelectorAll(respSel).length > prevResp ||
        document.querySelectorAll(thinkSel).length > prevThink,
      {
        respSel: responseSelector,
        prevResp: previousCount,
        thinkSel: thinkingSelector,
        prevThink: previousThoughtCount,
      },
      { timeout: 120000 }
    );

    // 4. Düşünme ve yanıt akışı tamamen bitene kadar akıllı bekleme (Maks. 10 dakika)
    const startTime = Date.now();
    const maxTotalWaitMs = 600000; // 10 dakika tavan süre
    const idleTimeoutMs = 90000;   // Hiçbir hareket/thinking yoksa 90 sn sonra kes
    let lastActivityTime = Date.now();
    let lastText = '';

    while (Date.now() - startTime < maxTotalWaitMs) {
      const state = await this.page.evaluate(
        ({ respSel, stopSel, thinkSel }) => {
          const isVisible = (sel) => {
            try {
              const el = document.querySelector(sel);
              return Boolean(el && (el.offsetParent !== null || el.getClientRects().length > 0));
            } catch {
              return false;
            }
          };

          const isGenerating = isVisible(stopSel);
          const isThinking = isVisible(thinkSel);

          const nodes = document.querySelectorAll(respSel);
          const lastNode = nodes[nodes.length - 1];
          const text = lastNode ? lastNode.innerText.trim() : '';

          return { isGenerating, isThinking, text };
        },
        { respSel: responseSelector, stopSel: stopBtnSelector, thinkSel: thinkingSelector }
      ).catch(() => null);

      if (state) {
        // Metin uzadıysa, Stop butonu aktifse veya Thinking paneli çalışıyorsa süreyi sıfırla
        if (state.text.length > lastText.length) {
          lastText = state.text;
          lastActivityTime = Date.now();
        }
        if (state.isGenerating || state.isThinking) {
          lastActivityTime = Date.now();
        }

        // Stop butonu kaybolduysa, düşünme bittiyse ve metin 2.5 sn boyunca sabit kaldıysa tamamlandı
        const idleMs = Date.now() - lastActivityTime;
        if (!state.isGenerating && state.text.length > 0 && idleMs > 2500) {
          return state.text;
        }
      }

      if (Date.now() - lastActivityTime > idleTimeoutMs) {
        break;
      }

      await this.page.waitForTimeout(400);
    }

    if (lastText.length > 0) {
      return lastText;
    }

    // Yedek olarak BaseProvider metoduna düş
    return await this.waitForResponseStability(responseSelector, stopBtnSelector);
  }
}