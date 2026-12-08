import React, { useState, useEffect, useRef } from 'react';
import {
  Send,
  Plus,
  RefreshCw,
  Sparkles,
  Bot,
  Cpu,
  AlertTriangle,
  CheckCircle2,
  Terminal,
  ArrowRightLeft,
  Paperclip,
  FileCode2,
  X,
  MessageSquare,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import MarkdownMessage from './components/MarkdownMessage';

const API_BASE = 'http://localhost:3099';
const STORAGE_KEY = 'ai_web_hub_threads_v1';

const MODEL_META = {
  claude: {
    name: 'Claude',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    activePill: 'border-amber-500/60 bg-amber-500/15 text-amber-200 shadow-[0_0_20px_-6px_rgba(245,158,11,0.4)]',
    dot: 'bg-amber-400',
    icon: Sparkles,
  },
  chatgpt: {
    name: 'ChatGPT',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    activePill: 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200 shadow-[0_0_20px_-6px_rgba(16,185,129,0.4)]',
    dot: 'bg-emerald-400',
    icon: Bot,
  },
  gemini: {
    name: 'Gemini',
    badge: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    activePill: 'border-indigo-500/60 bg-indigo-500/15 text-indigo-200 shadow-[0_0_20px_-6px_rgba(99,102,241,0.4)]',
    dot: 'bg-indigo-400',
    icon: Cpu,
  },
};

function formatResetTime(isoString) {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

function ProgressBar({ label, percent, resetAt, colorClass = 'bg-[#5e6ad2]' }) {
  const safePct = Math.min(100, Math.max(0, Number(percent) || 0));
  const resetText = formatResetTime(resetAt);

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[10.5px] text-zinc-400">
        <span>{label}</span>
        <span className="font-mono text-zinc-300">
          %{safePct} {resetText ? `• ↻ ${resetText}` : ''}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
        <div
          className={`h-full rounded-full transition-all duration-500 ${
            safePct >= 85 ? 'bg-rose-500' : safePct >= 60 ? 'bg-amber-400' : colorClass
          }`}
          style={{ width: `${safePct}%` }}
        />
      </div>
    </div>
  );
}

const createNewThread = () => ({
  id: `thread_${Date.now()}`,
  title: 'Yeni Çalışma Alanı',
  updatedAt: Date.now(),
  messages: [],
});

export default function App() {
  // Yerel depolamadan sohbet listesini yükle
  const [threads, setThreads] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [createNewThread()];
  });

  const [activeThreadId, setActiveThreadId] = useState(() => threads[0]?.id);
  const [selectedModel, setSelectedModel] = useState('gemini');
  const [limitsData, setLimitsData] = useState(null);
  const [input, setInput] = useState('');
  const [attachedFiles, setAttachedFiles] = useState([]); // { name, size, content }
  const [isDragging, setIsDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resettingAll, setResettingAll] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const bottomRef = useRef(null);
  const fileInputRef = useRef(null);

  const activeThread = threads.find((t) => t.id === activeThreadId) || threads[0];
  const messages = activeThread?.messages || [];
  const ActiveModelIcon = MODEL_META[selectedModel].icon;

  // Sohbetler değiştikçe localStorage'a yaz
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(threads));
    } catch {}
  }, [threads]);

  const fetchLimits = async (scanDom = false) => {
    try {
      const res = await fetch(`${API_BASE}/api/limits${scanDom ? '?scan=true' : ''}`);
      if (!res.ok) return;
      const data = await res.json();
      setLimitsData(data);
    } catch {}
  };

  useEffect(() => {
    fetchLimits();
    const timer = setInterval(() => fetchLimits(false), 6000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, loading]);

  // Dosya okuma yardımcısı (sürükle-bırak ve dosya seçici için)
  const processFiles = async (fileList) => {
    const files = Array.from(fileList);
    const loaded = [];

    for (const file of files) {
      if (file.size > 500 * 1024) {
        setErrorMsg(`"${file.name}" 500 KB sınırını aşıyor.`);
        continue;
      }
      try {
        const text = await file.text();
        loaded.push({
          name: file.name,
          size: file.size,
          content: text,
        });
      } catch {
        setErrorMsg(`"${file.name}" okunamadı.`);
      }
    }

    if (loaded.length > 0) {
      setAttachedFiles((prev) => [...prev, ...loaded]);
    }
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer?.files?.length) {
      await processFiles(e.dataTransfer.files);
    }
  };

  const updateActiveThreadMessages = (updater) => {
    setThreads((prev) =>
      prev.map((t) => {
        if (t.id !== activeThread.id) return t;
        const updatedMsgs = typeof updater === 'function' ? updater(t.messages) : updater;
        const firstUserText = updatedMsgs.find((m) => m.role === 'user')?.rawPrompt || t.title;
        return {
          ...t,
          title: firstUserText.slice(0, 38) + (firstUserText.length > 38 ? '...' : ''),
          updatedAt: Date.now(),
          messages: updatedMsgs,
        };
      })
    );
  };

  const lastAssistantMsg = [...messages].reverse().find((m) => m.role === 'assistant');
  const isModelSwitched = Boolean(lastAssistantMsg && lastAssistantMsg.senderModel !== selectedModel);

  const handleSend = async (e) => {
    e?.preventDefault();
    const text = input.trim();
    if ((!text && attachedFiles.length === 0) || loading) return;

    setErrorMsg('');

    // Ekli dosyalar varsa mesaj içeriğine kod bloğu olarak göm
    let combinedContent = text;
    if (attachedFiles.length > 0) {
      const filesBlock = attachedFiles
        .map((f) => {
          const ext = f.name.split('.').pop() || 'txt';
          return `📎 **Dosya:** \`${f.name}\`\n\`\`\`${ext}\n${f.content}\n\`\`\``;
        })
        .join('\n\n');
      combinedContent = text ? `${text}\n\n${filesBlock}` : filesBlock;
    }

    const userMessageObj = {
      role: 'user',
      rawPrompt: text || attachedFiles[0]?.name || 'Dosya Analizi',
      content: combinedContent,
      files: attachedFiles.map((f) => f.name),
      ts: Date.now(),
    };

    const nextMessages = [...messages, userMessageObj];
    updateActiveThreadMessages(nextMessages);
    setInput('');
    setAttachedFiles([]);
    setLoading(true);

    try {
      const res = await fetch(`${API_BASE}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: selectedModel,
          messages: nextMessages,
          contextSwitch: isModelSwitched,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Yanıt alınamadı');

      const reply = data.choices?.[0]?.message?.content || '';
      updateActiveThreadMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          senderModel: selectedModel,
          content: reply,
          ts: Date.now(),
        },
      ]);

      if (data.limits) setLimitsData(data.limits);
      else await fetchLimits(false);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Yeni ortak sohbet başlat + açık tarayıcı sekmelerini temizle
  const handleCreateNewThread = async () => {
    if (resettingAll || loading) return;
    setResettingAll(true);
    setErrorMsg('');
    try {
      await Promise.all(
        Object.keys(MODEL_META).map((m) =>
          fetch(`${API_BASE}/api/new-chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: m }),
          }).catch(() => {})
        )
      );
      const fresh = createNewThread();
      setThreads((prev) => [fresh, ...prev]);
      setActiveThreadId(fresh.id);
      setAttachedFiles([]);
    } finally {
      setResettingAll(false);
    }
  };

  const handleDeleteThread = (e, id) => {
    e.stopPropagation();
    setThreads((prev) => {
      const filtered = prev.filter((t) => t.id !== id);
      if (filtered.length === 0) {
        const fresh = createNewThread();
        setActiveThreadId(fresh.id);
        return [fresh];
      }
      if (id === activeThreadId) {
        setActiveThreadId(filtered[0].id);
      }
      return filtered;
    });
  };

  const providers = limitsData?.providers || {};

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={handleDrop}
      className="relative flex h-screen w-full overflow-hidden bg-[#010102] text-[#f7f8f8] selection:bg-[#5e6ad2]/40"
    >
      {/* Sürükle-Bırak Tam Ekran Katmanı */}
      {isDragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#010102]/85 backdrop-blur-md border-2 border-dashed border-[#5e6ad2] m-4 rounded-3xl">
          <div className="rounded-2xl bg-[#5e6ad2]/20 p-4 text-[#8b95ff] mb-3">
            <UploadCloud className="h-10 w-10 animate-bounce" />
          </div>
          <p className="text-base font-semibold text-white">Dosyayı Buraya Bırak</p>
          <p className="mt-1 text-xs text-zinc-400">
            Kod veya metin dosyası (.js, .py, .json, .md, .txt) doğrudan aktif sohbete eklenecek
          </p>
        </div>
      )}

      {/* SOL KENAR ÇUBUĞU: Sohbet Geçmişi + Canlı Kota Kartları */}
      <aside className="flex w-80 shrink-0 flex-col border-r border-white/[0.08] bg-white/[0.018] backdrop-blur-2xl">
        {/* Üst Marka ve Yeni Sohbet */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#5e6ad2]/40 bg-gradient-to-br from-[#5e6ad2]/30 to-[#5e6ad2]/10 text-[#9aa3ff]">
              <Terminal className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight">AI Web Hub</h1>
              <p className="text-[10.5px] text-zinc-500">Multi-Model Workspace</p>
            </div>
          </div>

          <button
            onClick={handleCreateNewThread}
            disabled={resettingAll || loading}
            className="flex items-center gap-1 rounded-lg bg-[#5e6ad2] px-2.5 py-1.5 text-xs font-medium text-white shadow-md shadow-[#5e6ad2]/25 transition hover:bg-[#6d78e0] disabled:opacity-40"
          >
            <Plus className={`h-3.5 w-3.5 ${resettingAll ? 'animate-spin' : ''}`} />
            Yeni
          </button>
        </div>

        {/* Kayıtlı Sohbet Geçmişi Listesi */}
        <div className="flex max-h-48 flex-col border-b border-white/[0.08] p-3">
          <div className="mb-2 px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500">
            Sohbet Geçmişi ({threads.length})
          </div>
          <div className="flex-1 space-y-1 overflow-y-auto pr-1">
            {threads.map((t) => {
              const isCurrent = t.id === activeThread.id;
              return (
                <div
                  key={t.id}
                  onClick={() => setActiveThreadId(t.id)}
                  className={`group flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs transition ${
                    isCurrent
                      ? 'bg-white/[0.08] text-white font-medium'
                      : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <MessageSquare className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    <span className="truncate">{t.title}</span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => handleDeleteThread(e, t.id)}
                    className="opacity-0 text-zinc-500 transition hover:text-rose-400 group-hover:opacity-100"
                    title="Sohbeti Sil"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Canlı Kota ve Limit Kartları */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500">
              Canlı Model Kotaları
            </span>
            <button
              onClick={() => fetchLimits(true)}
              title="Limitleri Şimdi Tara"
              className="rounded-md p-1 text-zinc-500 transition hover:bg-white/[0.06] hover:text-zinc-200"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          </div>

          {Object.entries(MODEL_META).map(([key, meta]) => {
            const stats = providers[key] || {};
            const Icon = meta.icon;
            const isSelected = selectedModel === key;
            const isLimited = stats.status === 'rate_limited';

            return (
              <div
                key={key}
                onClick={() => setSelectedModel(key)}
                className={`cursor-pointer rounded-xl border p-3 transition-all ${
                  isSelected
                    ? 'border-[#5e6ad2]/60 bg-white/[0.06] shadow-[0_0_24px_-10px_rgba(94,106,210,0.5)]'
                    : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.14] hover:bg-white/[0.035]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className={`flex h-6 w-6 items-center justify-center rounded-md border ${meta.badge}`}>
                      <Icon className="h-3.5 w-3.5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold">{meta.name}</span>
                        {stats.activeModel && (
                          <span className="rounded bg-white/[0.06] px-1.5 py-0.2 font-mono text-[9.5px] text-zinc-400">
                            {stats.activeModel.replace('claude-', '')}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {isLimited ? (
                    <span className="flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-400">
                      <AlertTriangle className="h-2.5 w-2.5" /> Dolu
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
                      <CheckCircle2 className="h-2.5 w-2.5" /> Hazır
                    </span>
                  )}
                </div>

                <div className="mt-2.5 space-y-2 border-t border-white/[0.06] pt-2">
                  {key === 'claude' && (
                    <>
                      <ProgressBar
                        label="5 Saatlik Pencere"
                        percent={stats.windows?.fiveHour?.usedPercent ?? stats.usedPercent ?? 0}
                        resetAt={stats.windows?.fiveHour?.resetAt || stats.resetAt}
                        colorClass="bg-amber-400"
                      />
                      <ProgressBar
                        label="7 Günlük Pencere"
                        percent={stats.windows?.sevenDay?.usedPercent ?? 0}
                        resetAt={stats.windows?.sevenDay?.resetAt}
                        colorClass="bg-[#5e6ad2]"
                      />
                    </>
                  )}

                  {key === 'chatgpt' && (
                    <>
                      <ProgressBar
                        label="Genel Kullanım"
                        percent={stats.usedPercent ?? 0}
                        resetAt={stats.resetAt}
                        colorClass="bg-emerald-400"
                      />
                      {typeof stats.remaining === 'number' && (
                        <div className="flex items-center justify-between text-[10.5px] text-zinc-400">
                          <span>Kalan Özel Hak</span>
                          <span className="font-mono text-emerald-300">{stats.remaining} mesaj</span>
                        </div>
                      )}
                    </>
                  )}

                  {key === 'gemini' && (
                    <div className="flex items-center justify-between text-[10.5px] text-zinc-400">
                      <span>Oturum İsteği</span>
                      <span className="font-mono text-indigo-300">{stats.usedSession || 0} mesaj</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      {/* SAĞ ANA SOHBET ALANI */}
      <main className="flex flex-1 flex-col bg-[radial-gradient(ellipse_at_top,_rgba(94,106,210,0.06),_transparent_60%)]">
        {/* Floating Glass Üst Bar */}
        <header className="flex items-center justify-between border-b border-white/[0.08] bg-[#010102]/75 px-6 py-3.5 backdrop-blur-xl">
          <div className="flex items-center gap-3">
            <h2 className="truncate max-w-md text-sm font-semibold text-zinc-100">
              {activeThread?.title}
            </h2>
            <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-[11px] text-zinc-400">
              {messages.length} mesaj
            </span>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-zinc-400">
            <span>Aktif Model:</span>
            <span className={`rounded-md border px-2 py-0.5 font-medium ${MODEL_META[selectedModel].badge}`}>
              {MODEL_META[selectedModel].name}
            </span>
          </div>
        </header>

        {/* Mesaj Akışı */}
        <div className="flex-1 overflow-y-auto px-6 py-6">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <div className="mb-4 rounded-2xl border border-white/[0.1] bg-gradient-to-b from-white/[0.06] to-white/[0.02] p-4 shadow-2xl">
                <ActiveModelIcon className="h-8 w-8 text-[#7d88f7]" />
              </div>
              <h3 className="text-lg font-semibold tracking-tight text-zinc-100">
                Ortak Yapay Zeka Çalışma Alanı
              </h3>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-500">
                Herhangi bir modeli seçerek başla. İstersen ekranın üzerine kod dosyası sürükleyip bırakabilir, sonraki adımda alttan farklı bir modele geçerek aynı kod üzerinde revize isteyebilirsin.
              </p>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-6">
              {messages.map((msg, idx) => {
                if (msg.role === 'user') {
                  return (
                    <div key={idx} className="flex flex-col items-end gap-1.5">
                      {msg.files?.length > 0 && (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {msg.files.map((fname, fIdx) => (
                            <span
                              key={fIdx}
                              className="inline-flex items-center gap-1 rounded-md border border-[#5e6ad2]/40 bg-[#5e6ad2]/15 px-2 py-0.5 font-mono text-[11px] text-indigo-200"
                            >
                              <FileCode2 className="h-3 w-3" />
                              {fname}
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-gradient-to-br from-[#5e6ad2] to-[#4c56b8] px-4 py-3 text-sm leading-relaxed text-white shadow-lg shadow-[#5e6ad2]/20 whitespace-pre-wrap">
                        {msg.rawPrompt || msg.content}
                      </div>
                    </div>
                  );
                }

                const senderMeta = MODEL_META[msg.senderModel] || MODEL_META.claude;
                const SenderIcon = senderMeta.icon;

                return (
                  <div key={idx} className="flex flex-col items-start gap-2">
                    <div className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-0.5 text-[11px] font-medium ${senderMeta.badge}`}>
                      <SenderIcon className="h-3 w-3" />
                      <span>{senderMeta.name}</span>
                    </div>

                    <div className="w-full rounded-2xl rounded-tl-sm border border-white/[0.08] bg-white/[0.035] px-5 py-4 shadow-xl backdrop-blur-md">
                      <MarkdownMessage content={msg.content} />
                    </div>
                  </div>
                );
              })}

              {loading && (
                <div className="flex items-center gap-2.5 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 py-3 text-xs text-zinc-300 w-fit">
                  <span className={`h-2 w-2 animate-ping rounded-full ${MODEL_META[selectedModel].dot}`} />
                  {MODEL_META[selectedModel].name} yanıt hazırlıyor...
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {/* Hata Bildirimi */}
        {errorMsg && (
          <div className="mx-auto mb-2 w-full max-w-3xl px-6">
            <div className="flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
              <span>{errorMsg}</span>
              <button onClick={() => setErrorMsg('')} className="text-rose-400 hover:text-white">
                ✕
              </button>
            </div>
          </div>
        )}

        {/* Alt Mesaj Kutusu, Dosya Ekleme ve Model Seçici */}
        <div className="border-t border-white/[0.08] bg-[#010102]/90 px-6 py-4 backdrop-blur-2xl">
          <div className="mx-auto max-w-3xl space-y-2.5">
            {/* Üst Satır: Model Seçici Haplar + Bağlam Transferi Uyarısı */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {Object.entries(MODEL_META).map(([key, meta]) => {
                  const Icon = meta.icon;
                  const active = selectedModel === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSelectedModel(key)}
                      className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all ${
                        active
                          ? meta.activePill
                          : 'border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:border-white/[0.16] hover:text-zinc-200'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {meta.name}
                    </button>
                  );
                })}
              </div>

              {isModelSwitched && (
                <span className="flex items-center gap-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-300">
                  <ArrowRightLeft className="h-3 w-3" />
                  Önceki bağlam {MODEL_META[selectedModel].name}&apos;a aktarılacak
                </span>
              )}
            </div>

            {/* Eklenen Dosya Kartları */}
            {attachedFiles.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {attachedFiles.map((file, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-2 rounded-lg border border-white/[0.12] bg-white/[0.05] px-2.5 py-1.5 text-xs text-zinc-200"
                  >
                    <FileCode2 className="h-3.5 w-3.5 text-[#8b95ff]" />
                    <span className="font-mono text-[11px]">{file.name}</span>
                    <span className="text-[10px] text-zinc-500">
                      ({Math.ceil(file.size / 1024)} KB)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-zinc-500 hover:text-rose-400"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Mesaj Formu + Dosya Seçici Buton */}
            <form onSubmit={handleSend} className="flex items-end gap-2.5">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) processFiles(e.target.files);
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Dosya Ekle (.js, .py, .json, .md, .txt)"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.04] text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
              >
                <Paperclip className="h-4 w-4" />
              </button>

              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={`${MODEL_META[selectedModel].name} modeline yaz veya ekrana dosya sürükle...`}
                className="max-h-40 flex-1 resize-none rounded-xl border border-white/[0.1] bg-white/[0.04] px-4 py-3 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-[#5e6ad2]"
              />

              <button
                type="submit"
                disabled={loading || (!input.trim() && attachedFiles.length === 0)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#5e6ad2] text-white shadow-lg shadow-[#5e6ad2]/25 transition hover:bg-[#6d78e0] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}