/**
 * Generate PWA App Icons from public/favicon.svg using sharp.
 *
 * Outputs into public/icons/:
 *   - icon-192.png          (192x192 standard app icon)
 *   - icon-512.png          (512x512 standard app icon)
 *   - icon-maskable-512.png (512x512 maskable icon with safe-zone cotton paper padding)
 *   - apple-touch-icon.png  (180x180 iOS home screen icon)
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const sourceSvg = path.join(projectRoot, 'public', 'favicon.svg');
const iconsDir = path.join(projectRoot, 'public', 'icons');

if (!fs.existsSync(sourceSvg)) {
  console.error('❌ public/favicon.svg not found.');
  process.exit(1);
}

fs.mkdirSync(iconsDir, { recursive: true });

const svgBuffer = fs.readFileSync(sourceSvg);

async function generateIcons() {
  await Promise.all([
    sharp(svgBuffer, { density: 300 })
      .resize(192, 192)
      .png({ compressionLevel: 9 })
      .toFile(path.join(iconsDir, 'icon-192.png')),

    sharp(svgBuffer, { density: 300 })
      .resize(512, 512)
      .png({ compressionLevel: 9 })
      .toFile(path.join(iconsDir, 'icon-512.png')),

    sharp(svgBuffer, { density: 300 })
      .resize(180, 180)
      .png({ compressionLevel: 9 })
      .toFile(path.join(iconsDir, 'apple-touch-icon.png')),

    // Maskable icon: center artwork inside the 75% safe zone on archival paper #FBF9F5
    (async () => {
      const inner = await sharp(svgBuffer, { density: 300 })
        .resize(384, 384)
        .png()
        .toBuffer();

      await sharp({
        create: {
          width: 512,
          height: 512,
          channels: 4,
          background: { r: 251, g: 249, b: 245, alpha: 1 },
        },
      })
        .composite([{ input: inner, top: 64, left: 64 }])
        .png({ compressionLevel: 9 })
        .toFile(path.join(iconsDir, 'icon-maskable-512.png'));
    })(),
  ]);

  console.log('✅ Generated PWA icons in public/icons/');
}

generateIcons().catch((err) => {
  console.error('❌ Failed to generate PWA icons:', err);
  process.exit(1);
});
