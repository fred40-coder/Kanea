import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'public');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, 'assets'), { recursive: true });

const filesToCopy = [
  ['index.html', 'index.html'],
  ['app.js', 'app.js'],
  ['style.css', 'style.css'],
  ['sw.js', 'sw.js'],
  ['pwa/firebase-bridge.js', 'firebase-bridge.js'],
  ['pwa/manifest.webmanifest', 'manifest.webmanifest'],
  ['pwa/icon.svg', 'icon.svg'],
  ['pwa/pwa-192x192.png', 'pwa-192x192.png'],
  ['pwa/pwa-512x512.png', 'pwa-512x512.png'],
  ['pwa/pwa-maskable-512x512.png', 'pwa-maskable-512x512.png'],
  ['pwa/apple-touch-icon.png', 'apple-touch-icon.png'],
  ['src/assets/images/kanea_adinkra_logo_1796289108499.jpg', 'assets/kanea-logo.jpg'],
];

for (const [srcRel, destRel] of filesToCopy) {
  const srcPath = path.join(root, srcRel);
  const destPath = path.join(outDir, destRel);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Missing static asset required for public build: ${srcRel}`);
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(srcPath, destPath);
}

console.log(`Prepared ${filesToCopy.length} static assets in public/`);
