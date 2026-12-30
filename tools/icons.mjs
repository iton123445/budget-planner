// Turns the Lucide icons in tools/icons into web/public/icons.js and Android drawables.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const here = new URL('./', import.meta.url), out = {};
const num = (a, k, d = 0) => Number(a[k] ?? d);
const toPath = {
  path: a => a.d,
  line: a => `M${a.x1} ${a.y1}L${a.x2} ${a.y2}`,
  circle: a => { const [x, y, r] = [num(a, 'cx'), num(a, 'cy'), num(a, 'r')]; return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`; },
  rect: a => { const [x, y, w, h, r] = [num(a, 'x'), num(a, 'y'), num(a, 'width'), num(a, 'height'), num(a, 'rx')];
    return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`; }
};
for (const file of readdirSync(new URL('icons/', here)).filter(f => f.endsWith('.svg'))) {
  const svg = readFileSync(new URL('icons/' + file, here), 'utf8');
  const paths = [...svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1).matchAll(/<(\w+)([^>]*?)\/?>/g)].map(([, tag, rest]) => {
    if (!toPath[tag]) throw new Error(`${file}: <${tag}> is not supported`);
    return toPath[tag](Object.fromEntries([...rest.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]])));
  });
  const name = file.replace('.svg', '');
  out[name] = paths.join(' ');
  writeFileSync(new URL(`../android/app/src/main/res/drawable/ic_${name.replaceAll('-', '_')}.xml`, here),
    `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">\n` +
    paths.map(d => `  <path android:pathData="${d}" android:strokeColor="#000" android:strokeWidth="2" android:strokeLineCap="round" android:strokeLineJoin="round"/>\n`).join('') + '</vector>\n');
}
writeFileSync(new URL('../web/public/icons.js', here), `// Made by tools/icons.mjs from Lucide (ISC license).\nexport default ${JSON.stringify(out, null, 1)};\n`);
