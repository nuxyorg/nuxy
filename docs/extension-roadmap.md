# Uzantı Yol Haritası — "aç, bak, kapat" araçları

Speed Test'in (2026-11-24) açtığı çizgide yeni araçlar: tek tuşla açılan, birkaç saniyede sonuç veren, klavyeyle yönetilen küçük uzantılar.

Her birinin klasörü `extensions/` altında açıldı ve içinde yalnızca `README.md` var. **README, uzantının tasarım belgesidir:**

- özellikler, kısayollar, ayarlar ve izinler
- gizlilik ve performans bütçesi
- mimari, uygulama aşamaları ve "bitti" kriterleri
- yazılacak testler, açık sorular, planlanan manifest

`manifest.json` yazılana kadar scanner klasörü atlar (`No manifest.json … skipping`), bu yüzden bu klasörler uygulamayı etkilemez.

> Yaşayan belge. Bir uzantı ilerledikçe durumunu güncelle ve changelog'a yaz. Uygulama TDD ile yapılır ([`rules/EXTENSION_GUIDE.md`](../rules/EXTENSION_GUIDE.md)): önce README'deki "Test Plan", sonra kod.

## Durum

| #   | Uzantı                | Klasör                           | Tür                              | Durum                                               | Öncelik |
| --- | --------------------- | -------------------------------- | -------------------------------- | --------------------------------------------------- | ------- |
| 0   | Speed Test            | `extensions/speed-test`          | tool                             | **Bitti**                                           | —       |
| 1   | Network Doctor        | `extensions/network-doctor`      | tool + provider                  | **Aşama 1–2 bitti** (aşama 3 / watch C'yi bekliyor) | —       |
| 2   | Port & Process Finder | `extensions/port-finder`         | tool + provider                  | README                                              | Yüksek  |
| 3   | Dev Toolkit           | `extensions/dev-toolkit`         | tool + provider                  | README                                              | Yüksek  |
| 4   | System Monitor        | `extensions/system-monitor`      | tool + glance                    | README                                              | Orta    |
| 5   | Disk Usage            | `extensions/disk-usage`          | tool                             | README                                              | Orta    |
| 6   | Regex Tester          | `extensions/regex-tester`        | tool                             | README                                              | Orta    |
| 7   | Color Tool            | `extensions/color-tool`          | tool + provider (metin ve resim) | README                                              | Orta    |
| 8   | Symbols & Emoji       | `extensions/symbols`             | tool + provider                  | README                                              | Orta    |
| 9   | Döviz çevirisi        | `extensions/calculator` (mevcut) | provider                         | README bölümü                                       | Orta    |

## Önerilen sıra

1. **Network Doctor:** Speed Test'in ölçüm ve puanlama kodunu ortak modüle taşımayı zorunlu kılar (aşağıda A). Sonraki araçlar da bundan yararlanır.
2. **Port Finder:** küçük, her gün kullanılır. Süreç durdurma mantığını (B) ilk kez yazar.
3. **Dev Toolkit:** ağ ve sistem bağımlılığı yok. Tamamen saf fonksiyonlar, en kolay test edilen araç.
4. **System Monitor:** B'yi Port Finder'dan devralır. C ve D'yi gerektirir.
5. **Döviz** (Calculator'a ek): küçük ve bağımsız.
6. **Disk Usage**, **Color Tool**, **Regex Tester**, **Symbols:** birbirinden bağımsız, istenen sırayla.

## Ortak altyapı işleri

Bunlar birden çok README'de geçen ihtiyaçlar. İlgili uzantıyla birlikte yapılmalı, önceden değil.

| #   | İş                                                                                                                                                             | Kim ister                                          | Not                                                                                                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | `extensions/shared/measure.ts`: `median`, `jitter`, `metricScore`, `gradeOf`, `combineScores`                                                                  | Speed Test, Network Doctor                         | **Yapıldı (2026-11-24).** Speed Test'in `utils/stats.ts` ve `utils/score.ts` dosyalarından taşındı, iki uzantı da oradan import ediyor. Testleri `extensions/shared/tests/`                               |
| B   | `extensions/shared/process.ts`: durdurma planı (sinyal, süreç grubu, systemd unit, container), korunan süreçler listesi, komut satırı maskeleme, `pkexec` yolu | Port Finder, System Monitor                        | Plan veri olarak döner, çalıştırma ayrı. Böylece tehlikeli kısım saf ve test edilebilir olur                                                                                                              |
| C   | `nuxy-sparkline` (ui-default): 60 noktalık satır içi grafik                                                                                                    | System Monitor, Network Doctor (watch), Speed Test | SVG polyline, tema tokenlarıyla. UI Gallery'ye eklenecek                                                                                                                                                  |
| D   | `core.fs.readMany(paths)` (kernel API)                                                                                                                         | System Monitor                                     | `/proc` dosyalarını tek host çağrısında okur. Bu olmazsa geçici çözüm `sh -c` ile toplu `cat`                                                                                                             |
| E   | EXTENSION_GUIDE'da izinli alt klasörler                                                                                                                        | Symbols (`data/`, `scripts/`)                      | Ya kural güncellenir ya veri `utils/` altına taşınır                                                                                                                                                      |
| F   | İkon paketi                                                                                                                                                    | Hepsi                                              | Şimdilik mevcut ikonlar kullanılıyor (`globe`, `link`, `code`, `chip`, `archive`, `scan-text`, `contrast`, `smile`). Eklenecekler: `activity`, `hard-drive`, `palette`, `regex`, `network`, `stethoscope` |

## Ortak ilkeler

- **Klavye öncelikli:**
  - Bütün eylemler status bar'daki key action'larla yapılır. Fareyle basılacak düğme yok.
  - Ok tuşu çiftleri basılı tutulunca tekrar eder (`pairedKeyAction` varsayılanı, 2026-11-24).
  - Yıkıcı eylemler basılı tutularak onaylanır (`trigger: 'hold'`).
- **Girdi her zaman omnibar'dan gelir.** Araçlar kendi `<input>`'unu çizmez. Regex Tester'ın çok satırlı test metni bunun tek istisna adayı, README'de açık soru olarak duruyor.
- **"Yapıştır, anında sonuç":**
  - Yüksek güvenle tanınan girdiler omnibar'da tek satır cevap verir: JWT ve timestamp → Dev Toolkit, `#ff8800` → Color Tool, `:3000` → Port Finder, `:tada` → Symbols.
  - Düşük güvenli tahminler omnibar'ı kirletmez, yalnızca araçta görünür.
- **Hüküm ve puan:** ölçüm yapan araçlar sonunda tek cümlelik bir hüküm verir: "sorun nerede, ne yapmalı". Network Doctor bir sağlık puanı verir. System Monitor PSI ile darboğazı adlandırır.
- **Pahalı işler yalnızca araç açıkken çalışır.**
  - Clipboard sızıntısı (changelog 2026-11-24) neden önemli olduğunu gösterdi: arka planda saniyede bir pahalı çağrı yok.
  - Glance'ler tek okuma yapar ve < 300 ms'de cevap verir.
  - Arka plan dinleme gerekiyorsa olay tabanlı olmalı (D-Bus sinyali), polling olmamalı.
- **Harici programlar:**
  - `core.shell.exec` ile çağrılır. Bu çağrının zaman aşımı yok, her komut kendi süre sınırıyla çağrılmalı (`ping -W`, `dig +time`, `timeout`).
  - Program yoksa araç çökmez: ilgili satır "gerekli: X" der, Package Manager'a yönlendirir.
- **Güvenlik:**
  - Silme yerine çöp kutusu kullanılır.
  - Komutlar çalıştırılmadan önce gösterilir.
  - `pkexec` yalnızca seçilen eylem için çağrılır.
  - Dışarıdan gelen deeplink sorgu doldurur, asla eylem başlatmaz.
  - Gizli bilgiler (parola, token) ekranda ve kopyada maskelenir.
- **Diller:** en, tr, ja. Arama verileri de yerelleştirilir: CLDR, döviz takma adları, cron cümleleri.

## Uzantı başına kilit kararlar

Ayrıntılar her uzantının README'sinde. Burada yalnızca tasarımı belirleyen kararlar var.

### 1. Network Doctor

- 12 kontrol, 5 aşama: yerel → router → DNS → internet → yol (MTU).
- Hüküm, sıralı kural tablosundan ilk eşleşen kuraldır.
- **DNS ölçümü** rastgele, önbelleğe girmeyen alt alan adlarıyla yapılır (`nd-<random>.cloudflare.com`). Yoksa ölçülen şey `systemd-resolved` önbelleği olurdu.
- **Arayüz** varsayılan rotadan seçilir. Docker ve libvirt köprüleri, `veth` asla seçilmez.
- **Kopyalanan rapor** IP, MAC ve SSID'leri varsayılan olarak maskeler.
- **Aşama 3:** "watch" modu, aralıklı Wi-Fi kopmalarını yakalamak için.
- **0.1.0 kararları:** IPv6 yalnızca bilgi amaçlı, puana girmez. Araç kapalıyken arka plan bildirimi yok. Kontroller üç dalgada çalışır (yerel → router + DNS + internet → MTU), bir çalıştırma ~5 sn. Ayrıntılar README'nin "Decisions" bölümünde.

### 2. Port & Process Finder

- **Doğru durdurma:**
  - Düz süreç → `kill`.
  - Dev sunucusu → süreç grubu.
  - systemd unit → `systemctl stop`. `kill` işe yaramaz, systemd yeniden başlatır.
  - `docker-proxy` → `docker stop`.
- **Korunan süreçler** asla durdurulamaz: PID 1, Nuxy, compositor ve oturum.
- **Diğer kullanıcıların soketleri:** sahip UID'si `/proc/net/tcp` üzerinden bulunur.
- **Ek sorgular:** `free 3000` (boş port), `established` (aşama 3).

### 3. Dev Toolkit

- 15 tür. Her biri tek dosya ve tek arayüz: `detect` + `conversions`.
- **Zincirleme:** ⇧Enter, sonucu yeni girdi yapar. Örnek: Base64 → JSON → `| .data.id`.
- **Güvenli jq alt kümesi:** yalnızca yol ifadeleri, fonksiyon yok.
- **Ağ izni yok, girdi geçmişi yok.** Token'lar diske yazılmaz.

### 4. System Monitor

- **Hüküm PSI'dan gelir** (`/proc/pressure/{cpu,memory,io}`): CPU %15'ken makinenin neden yavaş olduğunu (IO / swap) gösterir.
- **Süreçler uygulamaya göre gruplanır.** GNOME ve KDE'nin `app-*.scope` cgroup'ları kullanılır. Firefox'un 30 süreci tek satır olur.
- **Örnekleme:**
  - `/proc` toplu okunur, süreç başına host çağrısı yapılmaz.
  - Yalnızca araç açıkken çalışır. Glance hiç örnekleme yapmaz.

### 5. Disk Usage

- **"Reclaimable" görünümü:**
  - 14 aday.
  - Mümkünse aracın kendi temizlik komutu kullanılır (`pnpm store prune`, `docker system prune`, `journalctl --vacuum-time`).
  - Aksi halde çöp kutusu.
- **df ≠ du açıklaması:** btrfs snapshot'ları, silinmiş ama açık dosyalar, ayrılmış bloklar.
- **Tarama** iptal edilebilir ve akışlıdır. `gdu` / `dust` varsa onlar kullanılır.

### 6. Regex Tester

- **JS motoru** Web Worker'da, zaman aşımıyla çalışır. Felaket backtracking UI'ı dondurmaz.
- **Statik ReDoS uyarısı** düzeltme önerisiyle gelir.
- **Diğer motorlar:** PCRE, Python ve Go gerçek motorla test edilir, emülasyon yok.
- **Kod çıktısı** 8 dil için, doğru kaçışla.

### 7. Color Tool

- **WCAG kontrast** + APCA. Geçmeyen çifte en yakın geçen renk önerilir: OKLCH'de yalnızca açıklık değişir.
- **Paletler** OKLCH'de üretilir, algısal olarak eşit adımlar.
- **Ekrandan renk seçme:** GNOME/KDE'de portal `PickColor`, ek program gerekmez. Bu makinede doğrulandı.
- **Resimden palet:** yapıştırılan resmin baskın renkleri (`providerAccepts: ["image"]`, OKLab k-means).

### 8. Symbols & Emoji

- **Arama** CLDR verileriyle en/tr/ja yapılır: `kalp`, `heart` ve `ハート` aynı sonucu bulur.
- **"Identify" modu:** yapıştırılan karakterin ne olduğunu söyler. Görünmez karakterleri ve homoglyph'leri gösterir.
- **Otomatik yapıştırma** GNOME Wayland'de mümkün değil (sanal klavye protokolü yok). Bu yüzden varsayılan kapalıdır, varsayılan davranış kopyalamaktır.

### 9. Döviz (Calculator)

- **Ayrı uzantı değil:** sözdizimi birim çevirisiyle aynı (`100 usd to try`). İki provider aynı sorguda çakışırdı.
- **Kaynaklar:**
  - Frankfurter (`api.frankfurter.dev/v1`, ECB kurları, TRY dahil) birincil.
  - `open.er-api.com` (160+ para birimi) yedek.
  - İkisi de anahtarsız, 2026-11-24'te doğrulandı.
- **Kurlar** yalnızca döviz sorgusu yazıldığında çekilir ve 6 saat önbelleklenir. Çevrimdışıyken son kurlar tarihiyle gösterilir.
- **Kripto:** aşama 2.
