# Chrome Web Store Release Guide

## 1) Final extension package structure

Only upload the contents of the `extension` folder:

- `manifest.json`
- `background.js`
- `content.js`
- `popup.html`
- `popup.js`
- `styles.css`
- `icons/icon16.png`
- `icons/icon48.png`
- `icons/icon128.png`

## 2) Validate locally before packaging

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select the `extension` folder
5. Confirm there are no load errors and test:
   - popup actions
   - right-click menu (`Rewrite with AI`)
   - free usage counter / upgrade panel

## 3) Create ZIP package (Windows PowerShell)

Run from project root:

```powershell
if (Test-Path ".\\AI-Writing-Assistant-Extension-v1.0.1.zip") { Remove-Item ".\\AI-Writing-Assistant-Extension-v1.0.1.zip" -Force }
Compress-Archive -Path ".\\extension\\*" -DestinationPath ".\\AI-Writing-Assistant-Extension-v1.0.1.zip"
```

Upload `AI-Writing-Assistant-Extension-v1.0.1.zip` to Chrome Web Store.

## 4) Chrome Web Store upload checklist

- Extension version in `manifest.json` is updated
- Store listing text, screenshots, and privacy policy are prepared
- Permissions are explained clearly
- No development/test files are included in the ZIP
