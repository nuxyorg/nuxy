# Eski uzantı kodları (fikir arşivi)

Bu klasördeki uzantılar eski React tabanlı uzantı API'siyle yazıldı (`frontend.tsx`, `window.React`, `@nuxy/extension-sdk`). Bugünkü yapıyla **derlenmezler** ve scanner bunları görmez. Burada yalnızca örnek kod ve fikir kaynağı olarak duruyorlar.

Taşırken:

- `backend.ts`, `types.ts`, `locales/` ve testler çoğunlukla yeniden kullanılabilir (`core.registry.registerTool` vb. hâlâ geçerli). Paket adı artık `@nuxyorg/extension-sdk`.
- Arayüz Lit ile yeniden yazılır: `frontend.ts` + `controller.ts` + manifest'te `entry.element`. Örnek: `extensions/world-clock`, helper için `extensions/gradient`.
- Taşınan uzantının klasörünü buradan sil ve `docs/extension-roadmap.md` içindeki durumunu güncelle.

Lint, prettier ve cspell bu klasörü yok sayar.
