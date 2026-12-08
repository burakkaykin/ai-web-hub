const MAX_CONTEXT_CHARS = 6500; // Web arayüzleri için ideal hızlı yazma ve token sınırı
const OLLAMA_URL = 'http://localhost:11434/api/generate';

/**
 * Eski mesajlardaki dev kod bloklarını budar, en son kod bloğunu tam bırakır.
 */
function pruneOldCodeBlocks(content, isRecent) {
  if (isRecent) return content;

  return content.replace(/```[\s\S]*?```/g, (block) => {
    const lines = block.split('\n');
    if (lines.length <= 12) return block;
    const lang = lines[0].replace('```', '').trim() || 'code';
    return `\`\`\`${lang}\n// [... Önceki turdaki ${lines.length - 2} satırlık ${lang} bloğu bağlam tasarrufu için kısaltıldı ...]\n\`\`\``;
  });
}

/**
 * İsteğe bağlı: Yerel Ollama açıksa eski mesajları 4 maddede teknik özete sıkıştırır.
 * Ollama kapalıysa hızlıca null döner ve yerel kesme (truncation) devreye girer.
 */
async function tryLocalOllamaSummary(textBlock) {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);

    const res = await fetch(OLLAMA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: 'gemma4-fast',
        prompt:
          `Aşağıdaki teknik sohbet geçmişini Türkçe olarak en fazla 5 kısa maddeyle özetle. ` +
          `Dosya adlarını, kararları ve mevcut durumu koru, gereksiz sohbetleri at:\n\n${textBlock}`,
        stream: false,
      }),
    });

    clearTimeout(timeout);
    if (!res.ok) return null;
    const data = await res.json();
    return data.response?.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Hedef model için optimize edilmiş, minimum boyutlu bağlam prompt'u üretir.
 */
export async function buildOptimizedPrompt({ targetModel, messages, lastSeenIndex = 0 }) {
  const lastUserMsg = messages[messages.length - 1]?.content || '';
  const priorMessages = messages.slice(0, -1);

  // 1. Model zaten son mesajı biliyorsa bağlam ekleme
  if (priorMessages.length === 0 || lastSeenIndex >= priorMessages.length) {
    return {
      prompt: lastUserMsg,
      meta: { mode: 'direct', injectedCount: 0, charLength: lastUserMsg.length },
    };
  }

  // 2. Sadece bu modelin henüz görmediği mesajları (Delta) al
  const unseenMessages = priorMessages.slice(Math.max(0, lastSeenIndex));

  // 3. Son 2 mesaj hariç eskilerdeki uzun kod bloklarını buda
  const formattedParts = unseenMessages.map((m, idx) => {
    const isRecent = idx >= unseenMessages.length - 2;
    const who = m.role === 'user' ? 'Kullanıcı' : `Asistan (${m.senderModel || 'model'})`;
    const cleanText = pruneOldCodeBlocks(m.content, isRecent);
    return `[${who}]:\n${cleanText}`;
  });

  let contextBody = formattedParts.join('\n\n');
  let mode = lastSeenIndex > 0 ? 'delta_sync' : 'full_pruned';

  // 4. Karakter bütçesini aşıyorsa sıkıştır (önce Ollama dene, yoksa sondan bütçeye sığdır)
  if (contextBody.length > MAX_CONTEXT_CHARS) {
    const olderChunk = contextBody.slice(0, contextBody.length - 3500);
    const latestChunk = contextBody.slice(-3500);

    const summary = await tryLocalOllamaSummary(olderChunk);
    if (summary) {
      contextBody = `[Önceki Konuşma Özeti]:\n${summary}\n\n[Son Mesajlar]:\n${latestChunk}`;
      mode = 'ollama_compressed';
    } else {
      contextBody = `...[önceki mesajlar kısaltıldı]...\n\n${contextBody.slice(-MAX_CONTEXT_CHARS)}`;
      mode = 'sliding_window';
    }
  }

  const finalPrompt =
    `Ortak sohbet bağlamı (yalnızca senin henüz görmediğin son gelişmeler):\n` +
    `--- BAĞLAM ---\n${contextBody}\n--- BAĞLAM SONU ---\n\n` +
    `Yeni İstek:\n${lastUserMsg}`;

  return {
    prompt: finalPrompt,
    meta: {
      mode,
      injectedCount: unseenMessages.length,
      charLength: finalPrompt.length,
    },
  };
}