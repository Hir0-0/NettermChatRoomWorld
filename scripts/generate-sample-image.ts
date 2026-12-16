/**
 * Generates a high-contrast retro geometric sample PNG (assets/sample-bbs.png)
 * for quickly testing /ascii and E2EE image transfers with /send.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { Jimp } from 'jimp';

async function run(): Promise<void> {
  const width = 128;
  const height = 128;
  const image = new Jimp({ width, height, color: 0x0a0d14ff });

  const cx = width / 2;
  const cy = height / 2;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const border = x < 4 || x >= width - 4 || y < 4 || y >= height - 4;
      const ring = Math.abs(dist - 44) < 5 || Math.abs(dist - 24) < 4;
      const core = dist < 12;
      const diag = Math.abs(Math.abs(dx) - Math.abs(dy)) < 3 && dist < 50;

      let rgba = 0x101420ff;
      if (border) rgba = 0xffffffff;
      else if (core) rgba = 0xfff080ff;
      else if (ring) rgba = 0x50e0ffff;
      else if (diag) rgba = 0xb070ffff;
      else if (dist < 56) {
        const shade = Math.max(20, Math.round(140 - dist * 2));
        rgba = ((shade << 24) | (shade << 16) | (Math.min(255, shade + 40) << 8) | 0xff) >>> 0;
      }
      image.setPixelColor(rgba, x, y);
    }
  }

  const outPath = path.resolve(process.cwd(), 'assets', 'sample-bbs.png');
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await image.write(outPath as `${string}.png`);
  console.log(`[OK] Imagem de exemplo gerada em: ${outPath}`);
}

void run();
