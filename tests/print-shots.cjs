// Prints screenshots as notices so they can be reviewed without downloading the artifact.
// A notice holds 4 KB and a step keeps 10 of them, so images are shrunk and split; pass the step number.
const fs = require('fs');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const chunks = [];
  for (const f of fs.readdirSync('shots').sort((a, b) => parseInt(a, 10) - parseInt(b, 10))) {
    const src = `data:image/jpeg;base64,${fs.readFileSync(`shots/${f}`).toString('base64')}`;
    const webp = await page.evaluate(async (url) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = 270;
      c.height = Math.round((img.height * 270) / img.width);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/webp', 0.45).split(',')[1];
    }, src);
    const parts = webp.match(/.{1,4000}/g);
    parts.forEach((p, i) => chunks.push([`shot-${f.replace('.jpg', '')}-${String(i).padStart(2, '0')}`, p]));
  }
  const step = Number(process.argv[2]);
  for (const [title, data] of chunks.slice(step * 10, step * 10 + 10)) console.log(`::notice title=${title}::${data}`);
  await browser.close();
})();
