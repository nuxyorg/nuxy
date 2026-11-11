# 09-image-actions + Ollama vision

## `com.nuxy.image-actions` (category utilities, `providerAccepts: ["image"]`, permissions shell + clipboard)

Shows the following items when an attachment is present. The section title is "Image".

- **Extract text (OCR):**
  - `tesseract <path> - -l <langs>`. The languages are the intersection of `tesseract --list-langs` and the `ocrLanguages` setting (default `tur+eng`).
  - If those languages are missing, the item reads "Install OCR languages", and Enter opens the Package Manager with `tesseract-data-tur tesseract-data-eng`.
  - The result opens in a small tool:
    - Left: the text, one item per paragraph.
    - Right: the image thumbnail.
    - Enter copies everything; Space plus Enter copies the selected paragraphs.
    - Ctrl+K: "Ask AI about the text", which hands off to Ollama with the text as the query.
- **Search with Google Lens:**
  - Multipart `encoded_image` upload to `lens.google.com/v3/upload`; the redirect URL opens with `xdg-open`.
  - **Unofficial endpoint.** If it fails, fall back to copying the image to the clipboard and opening `lens.google.com`.
  - The subtitle says "The image is sent to Google".
- **Ask AI:** delegated to Ollama (below).
- **Copy:** copies the image to the clipboard.
- **Save:** to `~/Pictures/Nuxy/YYYY-MM-DD_HHMMSS.png`, shown in the file manager (`gio open dir`).
- **Pasting an image together with text:** the free text acts as a filter and priority. For example, `ocr` brings OCR to the top, and `lens` brings Lens.
- **Tests:** language intersection, command builders, the Lens fallback path, and save-path generation.

## Ollama vision (`extensions/ollama`)

- **`types.ts`:** `ChatMessage.images?: string[]` (base64, read from the attachment path by the backend).
- **`controller.ts:189`:** the image is sent to `/api/chat` with the message.
- **Manifest:** `providerAccepts: ["image"]`. With an attachment, eval returns "Ask AI about this image", plus the extra text if any.
- **Tool flow:**
  1. The tool reads the image from its `attachments` property.
  2. A thumbnail appears above the input area.
  3. The first message is sent with the image. If text was typed in the omnibar, it is sent straight away (`autoSubmit`); if not, the user is expected to type a question.
- **Capability check:**
  - `/api/show` `capabilities.includes('vision')`.
  - If the current model can't handle images, an alert appears: "This model can't process images", plus a quick picker of vision models (filtered from `/api/tags` + `/api/show`).
  - The choice is remembered for this conversation only.
- **Bubble:** the user message shows a thumbnail.
- **Tests:** the images field, the capability check, the attachment → first message path, and autoSubmit.
