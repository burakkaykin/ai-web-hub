# AI Web Hub (`ai-web-proxy`)

Web tabanlı **Claude**, **ChatGPT** ve **Gemini** aboneliklerini tek bir birleşik API (`http://localhost:3099`) ve modern bir çalışma alanı arayüzü altında birleştiren çok modelli yapay zeka proxy sistemi.

---

## Temel Özellikler

* **Ortak Çalışma Alanı (Shared-Context Thread):** Tek bir sohbet penceresi içinde mesaj bazlı model geçişi yapılabilir. Örneğin Gemini ile oluşturulan bir kod bloğu üzerinde bir sonraki adımda doğrudan Claude veya ChatGPT'den revize istenebilir.
* **Akıllı Bağlam Sıkıştırma (`contextManager`):** Model değişimlerinde tüm geçmişi tekrar göndermek yerine **Delta Senkronizasyonu** (yalnızca ilgili modelin görmediği ara mesajlar), eski kod bloklarını budama ve isteğe bağlı yerel **Ollama** özetleme katmanı kullanarak token ve gecikme süresini minimumda tutar.
* **Canlı Kota ve Limit Takibi (`/api/limits`):**
  * **Claude:** Ağ akışındaki `message_limit` paketlerinden **5 saatlik (`5h`)** ve **7 günlük (`7d`)** kullanım yüzdelerini ve sıfırlanma saatlerini okur.
  * **ChatGPT:** SSE `delta_encoding v1` akışındaki `limits_progress` ve `/usage` uç noktasından plan, kullanım yüzdesi ve kalan hakları ayrıştırır.
  * **Gemini:** Oturum bazlı istek sayacı ve DOM/ağ kota uyarı takibi sağlar.
* **OpenAI Uyumlu Gateway (`/v1/chat/completions`):** Standart HTTP/JSON istemcileriyle doğrudan entegre edilebilir.
* **Modern Koyu Arayüz (`client/`):** React + Tailwind CSS ile geliştirilmiş; sürükle-bırak dosya yükleme, sözdizimi renklendirmeli kod blokları, tek tıkla kod kopyalama ve `localStorage` tabanlı yerel sohbet geçmişi sunar.

---

## Proje Yapısı

```text
ai-web-proxy/
├── src/
│   ├── server.js                 # Express API sunucusu (/v1/chat/completions, /api/limits, /api/new-chat)
│   ├── contextManager.js         # Delta senkronizasyonu, kod budama ve Ollama özetleme motoru
│   ├── limitTracker.js           # Üç sağlayıcı için birleşik kota ve sıfırlanma deposu
│   └── providers/
│       ├── baseProvider.js       # Playwright Persistent Context, ortak ağ dinleyici ve hızlı yazma
│       ├── claude.js             # Claude SSE akışı ve 5h/7d limit ayrıştırıcı
│       ├── chatgpt.js            # ChatGPT HTTP/WebSocket stream kancası ve delta v1 ayrıştırıcı
│       └── gemini.js             # Gemini DOM kararlılık ve yanıt okuyucu
├── client/                       # React + Vite + Tailwind CSS arayüzü
│   └── src/
│       ├── App.jsx               # Ortak sohbet ekranı, model seçici, sürükle-bırak dosya ve kota barları
│       └── components/
│           └── MarkdownMessage.jsx # Markdown ve sözdizimi renklendirmeli kod bloğu bileşeni
├── profiles/                     # Kalıcı tarayıcı oturumları (.gitignore ile hariç tutulur)
└── package.json
```

---

## Kurulum ve Çalıştırma

### 1. Backend Bağımlılıklarını Yükle ve Başlat
```bash
npm install
node src/server.js
```
> **Not:** İlk çalıştırmada açılan Chrome pencerelerinden Claude, ChatGPT ve Gemini hesaplarına bir kez giriş yapman yeterlidir. Oturum bilgileri `profiles/` dizininde yerel olarak saklanır.

### 2. Frontend Arayüzünü Başlat
Yeni bir terminal sekmesinde:
```bash
cd client
npm install
npm run dev
```
Arayüze tarayıcıdan `http://localhost:5173` adresinden erişebilirsin.

---

## API Uç Noktaları

| Metot | Uç Nokta | Açıklama |
| :--- | :--- | :--- |
| `POST` | `/v1/chat/completions` | Seçilen modele (`claude`, `chatgpt`, `gemini`) optimize edilmiş bağlam ile mesaj gönderir. |
| `GET` | `/api/limits` | Üç modelin anlık kota yüzdelerini, sıfırlanma zamanlarını ve önerilen müsait modeli döner. |
| `POST` | `/api/new-chat` | İlgili sağlayıcının tarayıcı sekmesinde yeni bir sohbet başlatır. |
| `POST` | `/api/limits/reset` | Yerel oturum mesaj sayaçlarını sıfırlar. |

---

## Güvenlik Notu

Tarayıcı oturum çerezlerini barındıran `profiles/` klasörü güvenlik nedeniyle `.gitignore` dosyasına eklenmiştir. Bu klasörü asla herkese açık bir depoya yüklemeyin.