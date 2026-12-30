// Draws the logo for the website and the phone app. Run from the project folder after npm ci in web/.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const sharp = createRequire(new URL('../web/node_modules/miniflare/package.json', import.meta.url))('sharp');
const BG = '#10382b';
// A "B" on a 54 by 54 grid: stem, savings bar, free-to-spend bar.
const PARTS = [
  ['#FFFFFF', 'M5 0h4a5 5 0 0 1 5 5v44a5 5 0 0 1-5 5h-4a5 5 0 0 1-5-5v-44a5 5 0 0 1 5-5z'],
  ['#F6C044', 'M22 0h9.5a12.5 12.5 0 0 1 0 25h-9.5a4 4 0 0 1-4-4v-17a4 4 0 0 1 4-4z'],
  ['#3FCF8E', 'M22 29h19.5a12.5 12.5 0 0 1 0 25h-19.5a4 4 0 0 1-4-4v-17a4 4 0 0 1 4-4z']
];
const svg = (scale, radius) => {
  const at = 54 - 27 * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108"><rect width="108" height="108" rx="${radius}" fill="${BG}"/><g transform="translate(${at} ${at}) scale(${scale})">${PARTS.map(([c, d]) => `<path fill="${c}" d="${d}"/>`).join('')}</g></svg>\n`;
};
const root = new URL('../', import.meta.url), web = new URL('web/public/', root), res = new URL('android/app/src/main/res/', root);
writeFileSync(new URL('icon.svg', web), svg(1.1, 25));
for (const size of [180, 192, 512]) writeFileSync(new URL(`icon-${size}.png`, web), await sharp(Buffer.from(svg(.95, 0)), { density: 400 }).resize(size).png({ compressionLevel: 9 }).toBuffer());
const vector = (size, view, scale, plain) => {
  const at = view / 2 - 27 * scale;
  return `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="${size}dp" android:height="${size}dp" android:viewportWidth="${view}" android:viewportHeight="${view}">
    <group android:translateX="${at}" android:translateY="${at}" android:scaleX="${scale}" android:scaleY="${scale}">
${PARTS.map(([c, d]) => `        <path android:fillColor="${plain ? '#FFFFFF' : c}" android:pathData="${d}" />`).join('\n')}
    </group>
</vector>\n`;
};
writeFileSync(new URL('drawable/logo.xml', res), vector(108, 108, .82));
writeFileSync(new URL('drawable/ic_notification.xml', res), vector(24, 60, 1, true));
