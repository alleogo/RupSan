// Makes the icon and splash sources in assets/ from the website logo (Settings › navbar logo), cropped to a
// square from the middle, the way the site shows it. Then run `npm run icons`.
//   node make-icon-sources.js path/to/logo.jpg
const sharp = require('sharp');
const path = require('path');

const BG = '#050505';
const src = process.argv[2];
if (!src) { console.error('Usage: node make-icon-sources.js path/to/logo.jpg'); process.exit(1); }
const out = (f) => path.join(__dirname, 'assets', f);

(async () => {
  const meta = await sharp(src).metadata();
  const side = Math.min(meta.width, meta.height);
  const square = () => sharp(src).extract({ left: Math.round((meta.width - side) / 2), top: Math.round((meta.height - side) / 2), width: side, height: side });

  // Full-bleed square: iOS icon and older Android icons (the system rounds the corners)
  await square().resize(1024, 1024).png().toFile(out('icon-only.png'));
  // Android adaptive icon: the generator insets it by a sixth on each side, which is the part the launcher
  // shows (through a circle or rounded square), so the logo fills the whole foreground
  await square().resize(1024, 1024).png().toFile(out('icon-foreground.png'));
  await sharp({ create: { width: 1024, height: 1024, channels: 4, background: BG } }).png().toFile(out('icon-background.png'));
  // Splash: the logo in the middle of a dark screen, with rounded corners
  const s = 800, r = 96;
  const mask = Buffer.from(`<svg width="${s}" height="${s}"><rect width="${s}" height="${s}" rx="${r}" ry="${r}"/></svg>`);
  const rounded = await square().resize(s, s).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
  for (const f of ['splash.png', 'splash-dark.png']) {
    await sharp({ create: { width: 2732, height: 2732, channels: 4, background: BG } })
      .composite([{ input: rounded, gravity: 'center' }]).png().toFile(out(f));
  }
  console.log('Made assets/icon-only.png, icon-foreground.png, icon-background.png, splash.png, splash-dark.png');
})().catch(e => { console.error(e); process.exit(1); });
