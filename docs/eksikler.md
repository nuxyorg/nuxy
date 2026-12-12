# Nuxy — Eksikler ve yapılacaklar

> **Uyarı:** Bu liste `~/Documents/nuxyeksikler` notundan aktarıldı (2026-12-12). Maddelerin çoğu o tarihten sonra yapılmış olabilir — kodda doğrulanmadan “yapılacak” sanma. Aşağıda kod taramasıyla işaretlenenler `[x]`; emin olunamayanlar veya kısmen kalanlar `[ ]` / notlu bırakıldı.

> Kaynak notundan aktarım tarihi: 2026-12-12. Durum kontrolü: 2026-12-12 (repo taraması).

## Kurulum ve release

- [x] **`.desktop` dosyası**: `install.sh` `~/.local/share/applications/nuxy.desktop` yazar; Installation dokümanında manuel şablon da var. Deb paketi kendi entry’sini kuruyor. _(AppImage/deb odaklı; resmi Arch paketi yok, AUR yönlendirmesi var.)_

  ```ini
  [Desktop Entry]
  Name=Nuxy
  Comment=Nuxy Spotlight Launcher
  Exec=/home/xava/Documents/nuxy/nuxy.sh
  Icon=utilities-terminal
  Terminal=false
  Type=Application
  Categories=Utility;
  Keywords=launcher;spotlight;search;
  StartupNotify=false
  StartupWMClass=nuxy
  ```

- [x] **`install.sh`**: tek satır kurulum + platform ayrımı mevcut; `website/docs/guide/installation.md` içinde `curl` / `wget` örnekleri var.
- [x] **Installation dokümanı**: `website/docs/guide/installation.md` (quick install, paketler, manuel desktop entry, hotkey).
- Not: website, nxy gibi parçalar yakında ayrı repolara bölünecek.

## Omnibar

- [ ] **İçerik tipi algılama**: `classifyQuery` / `QueryContext` API + doküman + `relevantFor` / `queryAffinity` tipleri var; shell `eval`’e hâlâ çoğunlukla `{ text }` gönderiyor — context boost tam bağlanmamış olabilir. Doğrula / tamamla.
- [x] **Kullanım verisi**: shell `usage-stats.json` + `recordToolUsed` / affinity sıralaması.
- [x] Bilinmeyen kelimelerin altında kırmızı çizgi (spellcheck) çıkmamalı. _(omnibar’da `spellcheck="false"`.)_
- [ ] Hızlı yazma (fast typing) davranışı geliştirilmeli (referans: Instagram’dan Ümit’e atılan örnek).

## Güvenlik / dosya düzeni

- [x] `extensions-state`, `state-secret`, `trusted-keys` → `~/.nxy/security/` altında; `READ_ME_IMPORTANT.md` yazılıyor. _(İsim `secret/` değil `security/`.)_

## Extension geliştirme araçları — yol haritası çıkarılacak

Hepsinin kullanımı `website/docs` içine de eklenmeli.

- [ ] **Linter / doctor**: `nuxy-doctor` + ESLint (unsafe-svg vb.) mevcut; puanlayan `pnpm lint-ext` dokümanda “planned / henüz yok”.
- [ ] **Packager**: zaten var (`@nuxyorg/nxt` + packaging docs). İyi mi diye kontrol edilmeli, puanlanmalı.
- [ ] **MCP server ve skills**: MCP dokümanda beta/planned; `write-extension` skill var. MCP server paketi henüz yok.
- [x] **Docs**: website/docs altında extension / API / guide sayfaları var.
- [x] **Simulator**: `packages/ext-devserver` + `website/docs/extensions/simulator.md` (`pnpm dev-ext`).

## Genel

- [ ] Docs ve md dosyaları düzenlenmeli, eskiler silinmeli.
- [ ] Ctrl tuşu Mac, Linux ve Windows’ta farklı görünüyor; ayarlara bununla ilgili bir seçenek konmalı.
- [ ] Spec’ler yazılmalı.

## Hatalar ve UI düzeltmeleri

- [x] Pano yöneticisinde (clipboard) performans sorunu var. _(imageSignature: aynı görüntü her poll’da `readImage` edilmiyor; testler var.)_
- [x] Clipboard extension’ı anlık panoyu senkron çekiyorsa uygulamayı her seferinde yavaşlatır, dikkat. _(yukarıdaki lazy image read ile ele alınmış.)_
- [x] Ayarlardaki input’tan Esc ile de çıkılabilmeli. _(input Escape → blur; test var.)_
- [x] Ayarlarda sadece evet/hayır olan seçenekler switch olmalı. _(boolean satırlar → `nuxy-switch`.)_
- [x] Liste elemanlarında forward-looking scroll: `scrollBias` / `scrollLookahead` ile kenara yaslama (0 / max clamp) mevcut.
- [x] Store düzgün görünmüyor… Üç panelli yapı… _(şu an `nuxy-two-panel`: sol kategori / sağ liste+detay; eski boş-panel bug’ı için iki panelli çözüm uygulanmış.)_
- [x] Ctrl+K menüsünde alt menüye inince Esc üst menüye dönmeli; seçim korunmalı. _(command-palette testleri var.)_

### AngrySearch

- [ ] AngrySearch çalışmıyor. _(kod/testler var; runtime hâlâ bozuk olabilir — doğrula.)_
- [x] Ignored directories bir liste olmalı; dil ayarındaki gibi eklenebilmeli. _(settings `type: "list"` + migrasyon.)_

### Ollama

- [ ] Ollama için ikon eklenmeli. _(şu an generic `ai` ikonu.)_
- [ ] Ayarlardaki `gemma:e4b` modelini nasıl çekiyor? Uygulama açıkken model kurulursa sorun olur mu?
- [x] Ollama düşünürken (henüz yazmaya başlamadan) siyah boş bir mesaj kutusu görünüyor; içine inline loader konmalı. _(assistant + loading → inline spinner.)_
- [x] Mesajlara "kopyala", "tekrar dene" ikonları eklenmeli. Ollama tamamen klavyeyle kullanılabilmeli. Ctrl+K menüsüne de "son mesajı kopyala" ve "tekrar dene" eklenebilir. _(Ctrl+C / Ctrl+R + palette actions.)_
