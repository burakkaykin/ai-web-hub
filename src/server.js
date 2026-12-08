import express from 'express';
import cors from 'cors';
import { BaseProvider } from './providers/baseProvider.js';
import { buildOptimizedPrompt } from './contextManager.js';
import { getLimits, incrementUsage, resetSessionCounters } from './limitTracker.js';
const app = express();
app.use(cors());
app.use(express.json());
import { ChatGPTProvider } from './providers/chatgpt.js';
import { ClaudeProvider } from './providers/claude.js';
import { GeminiProvider } from './providers/gemini.js';
import { exec } from 'child_process';
const providers = {
  claude: new ClaudeProvider(),
  chatgpt: new ChatGPTProvider(),
  gemini: new GeminiProvider(),
};

// İlk giriş için: SETUP_MODE=true node src/server.js
const isSetup = process.env.SETUP_MODE === 'true';

(async () => {
  for (const provider of Object.values(providers)) {
    await provider.init();
  }
  console.log('Tüm sağlayıcılar tam tarayıcı modunda hazır.');

  // macOS'ta açılan otomasyon pencerelerini arka plana/Dock'a küçült (Cloudflare'i bozmaz)
  if (process.platform === 'darwin') {
    exec(`osascript -e 'tell application "Google Chrome" to set miniaturized of every window to true'`);
  }
})();

// Kendi arayüzünün limit barlarını besleyecek endpoint
app.get('/api/limits', async (req, res) => {
  // İsteğe bağlı ?scan=true parametresiyle açık sekmelerin DOM'unu anlık taratabilirsin
  if (req.query.scan === 'true') {
    await Promise.all(
      Object.values(providers).map((p) => p.scanDomForLimitWarnings().catch(() => {}))
    );
  }
  res.json(getLimits());
});
app.post('/api/limits/reset', (req, res) => {
  resetSessionCounters();
  res.json({ ok: true, limits: getLimits() });
});
// Tarayıcıdan hızlı test için GET ucu: /api/ask?model=gemini&prompt=selam
app.get('/api/ask', async (req, res) => {
  const { model = 'claude', prompt } = req.query;
  if (!prompt) return res.status(400).json({ error: 'prompt parametresi gerekli (?prompt=selam)' });

  const provider = providers[model];
  if (!provider) return res.status(400).json({ error: 'Geçersiz model' });
  if (provider.isBusy) return res.status(429).json({ error: 'Model şu an meşgul' });

  try {
    provider.isBusy = true;
    const reply = await provider.sendPrompt(String(prompt));
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.json({ model, prompt, reply, limits: getLimits()[model] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    provider.isBusy = false;
  }
  incrementUsage(model);
  await provider.scanDomForLimitWarnings();
});
app.post('/api/new-chat', async (req, res) => {
  const { model = 'claude' } = req.body;
  const provider = providers[model];
  if (!provider) return res.status(400).json({ error: 'Geçersiz model' });
  if (provider.isBusy) return res.status(429).json({ error: 'Model şu an meşgul' });

  try {
    provider.isBusy = true;
    await provider.page.goto(provider.url, { waitUntil: 'domcontentloaded' });
    res.json({ ok: true, model });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    provider.isBusy = false;
  }
});
// src/server.js içindeki /v1/chat/completions rotasını bununla değiştir:
// /v1/chat/completions rotası içinde:
app.post('/v1/chat/completions', async (req, res) => {
  const { model = 'claude', messages = [], lastSeenIndex = 0 } = req.body;
  const provider = providers[model];

  if (!provider) return res.status(400).json({ error: 'Geçersiz model seçimi' });
  if (provider.isBusy) return res.status(429).json({ error: 'Model şu an başka bir yanıt üretiyor' });
  if (!messages.length) return res.status(400).json({ error: 'Mesaj listesi boş' });

  try {
    provider.isBusy = true;

    const { prompt: optimizedPrompt, meta: contextMeta } = await buildOptimizedPrompt({
      targetModel: model,
      messages,
      lastSeenIndex,
    });

    const replyText = await provider.sendPrompt(optimizedPrompt);
    incrementUsage(model);
    await provider.scanDomForLimitWarnings();

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.json({
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion',
      model,
      choices: [{ index: 0, message: { role: 'assistant', content: replyText }, finish_reason: 'stop' }],
      contextMeta, // Örn: { mode: 'delta_sync', injectedCount: 2, charLength: 1420 }
      limits: getLimits(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    provider.isBusy = false;
  }
});

app.listen(3099, () => console.log('AI Web-to-API Proxy http://localhost:3099 üzerinde aktif'));