// Makes the generated splash images (and the large icon/splash sources) much smaller: 256 colours, best
// compression. They look the same on screen. Run after `npm run icons`.
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const files = [];
const walk = (dir, test) => {
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p, test);
    else if (f.endsWith('.png') && test(p)) files.push(p);
  }
};
walk(path.join(__dirname, 'android/app/src/main/res'), p => /splash/.test(p));
walk(path.join(__dirname, 'ios/App/App/Assets.xcassets/Splash.imageset'), () => true);
walk(path.join(__dirname, 'assets'), p => /splash/.test(p));

(async () => {
  let before = 0, after = 0;
  for (const f of files) {
    const input = fs.readFileSync(f);
    const out = await sharp(input).png({ palette: true, quality: 90, compressionLevel: 9, effort: 10 }).toBuffer();
    before += input.length;
    if (out.length < input.length) { fs.writeFileSync(f, out); after += out.length; } else after += input.length;
  }
  console.log(`${files.length} images: ${(before / 1e6).toFixed(1)} MB → ${(after / 1e6).toFixed(1)} MB`);
})().catch(e => { console.error(e); process.exit(1); });
