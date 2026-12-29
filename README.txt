ESPEEUNIT WEBSITE — QUICK START

1. If you received this as a ZIP file, extract it.
2. Upload the app files from this folder to a static web host (for example, Cloudflare Pages, Netlify, or GitHub Pages):
   index.html, sw.js, manifest.webmanifest, icon.svg, icon-maskable.svg,
   icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png
   Do not upload tests/, node_modules/, package.json, package-lock.json, or the PRD document.
3. Open the website using its HTTPS address.
4. On a supported mobile browser, use the browser menu and choose "Install app" or "Add to Home screen".
5. When deploying an update, bump the CACHE name in sw.js (for example espeeunit-v2 -> espeeunit-v3) so returning visitors receive the new version.

The website is a static, client-side application. It does not need a database or an account.
Calculations and settings are stored locally in the user's browser. The offline PWA cache is enabled after the first successful visit over HTTPS.
For production, test the install prompt and offline behavior on the target browsers and devices.

DEVELOPMENT

Automated acceptance checks live in tests/ and use only Node's built-in test runner plus jsdom (a dev dependency):
  npm install
  npm test
