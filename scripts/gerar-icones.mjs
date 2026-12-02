// Gera icone-192.png e icone-512.png a partir de public/icone.svg (usa o Chromium do Playwright).
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const svg = readFileSync('public/icone.svg', 'utf8');
const nav = await chromium.launch();
for (const tam of [192, 512]) {
  const p = await nav.newPage({ viewport: { width: tam, height: tam } });
  await p.setContent(`<body style="margin:0">${svg.replace('<svg ', `<svg width="${tam}" height="${tam}" `)}</body>`);
  await p.screenshot({ path: `public/icone-${tam}.png` });
}
await nav.close();
