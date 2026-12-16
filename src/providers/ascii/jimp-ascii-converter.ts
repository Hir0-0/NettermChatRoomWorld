/**
 * Image-to-ASCII converter powered by Jimp (PNG, JPEG, BMP, GIF, TIFF).
 * Scales images to terminal width with monospace aspect-ratio compensation
 * and supports grayscale ramps, compact mode, and optional ANSI 256-color output.
 */

import { Jimp } from 'jimp';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import type {
  AsciiCharsetMode,
  AsciiRenderOptions,
  AsciiRenderResult,
} from '../../domain/types.js';
import type { AsciiConverterPort } from '../../ports/index.js';

const CHAR_RAMPS: Record<AsciiCharsetMode, string> = {
  // Ordered dark -> light (classic BBS look on dark terminal backgrounds)
  standard: ' .:-=+*#%@',
  detailed: ' .\'`^",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$',
  blocks: ' ░▒▓█',
  compact: ' .:+*#@',
};

/** Monospace terminal character cells are roughly twice as tall as they are wide */
const MONOSPACE_ASPECT_CORRECTION = 0.5;
const COMPACT_ASPECT_CORRECTION = 0.36;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rgbToAnsi256(r: number, g: number, b: number): number {
  if (r === g && g === b) {
    if (r < 8) return 16;
    if (r > 248) return 231;
    return Math.round(((r - 8) / 247) * 24) + 232;
  }
  const ri = Math.round((r / 255) * 5);
  const gi = Math.round((g / 255) * 5);
  const bi = Math.round((b / 255) * 5);
  return 16 + 36 * ri + 6 * gi + bi;
}

export class JimpAsciiConverter implements AsciiConverterPort {
  async renderImageFile(
    filePath: string,
    options?: AsciiRenderOptions,
  ): Promise<Result<AsciiRenderResult, DomainError>> {
    try {
      const image = await Jimp.read(filePath);
      return ok(this.convertJimpImage(image, options));
    } catch (cause) {
      return err(
        domainError(
          'ASCII_DECODE_FAILED',
          `Nao foi possivel carregar/decodificar imagem "${filePath}"`,
          cause,
        ),
      );
    }
  }

  async renderImageBuffer(
    buffer: Buffer,
    options?: AsciiRenderOptions,
  ): Promise<Result<AsciiRenderResult, DomainError>> {
    try {
      const image = await Jimp.fromBuffer(buffer);
      return ok(this.convertJimpImage(image, options));
    } catch (cause) {
      return err(
        domainError(
          'ASCII_DECODE_FAILED',
          'Nao foi possivel decodificar buffer de imagem para ASCII',
          cause,
        ),
      );
    }
  }

  private convertJimpImage(
    image: {
      bitmap: { width: number; height: number; data: Uint8Array | Buffer };
      clone(): {
        resize(opts: { w: number; h: number }): {
          bitmap: { width: number; height: number; data: Uint8Array | Buffer };
        };
      };
    },
    options?: AsciiRenderOptions,
  ): AsciiRenderResult {
    const sourceWidth = image.bitmap.width;
    const sourceHeight = image.bitmap.height;
    const mode: AsciiCharsetMode = options?.compact
      ? 'compact'
      : (options?.mode ?? 'standard');
    const isCompact = mode === 'compact' || options?.compact === true;

    const requestedWidth = options?.width ?? (isCompact ? 48 : 72);
    const targetWidth = clamp(Math.floor(requestedWidth), 16, 160);
    const aspect = isCompact ? COMPACT_ASPECT_CORRECTION : MONOSPACE_ASPECT_CORRECTION;

    let targetHeight = Math.max(
      4,
      Math.round((sourceHeight / Math.max(1, sourceWidth)) * targetWidth * aspect),
    );
    const maxHeight = options?.maxHeight ?? (isCompact ? 22 : 48);
    if (targetHeight > maxHeight) {
      targetHeight = maxHeight;
    }

    const resized = image.clone().resize({ w: targetWidth, h: targetHeight });
    const ramp = CHAR_RAMPS[mode];
    const invert = options?.invert ?? false;
    const useColor = options?.color ?? false;

    const { data, width, height } = resized.bitmap;
    const lines: string[] = [];

    for (let y = 0; y < height; y++) {
      let row = '';
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const r = data[idx] ?? 0;
        const g = data[idx + 1] ?? 0;
        const b = data[idx + 2] ?? 0;
        const a = data[idx + 3] ?? 255;

        // Perceptual luminance (ITU-R BT.601) blended against dark terminal background for alpha
        const alphaScale = a / 255;
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) * alphaScale;
        const normalized = invert ? 1 - lum / 255 : lum / 255;
        const charIndex = clamp(
          Math.round(normalized * (ramp.length - 1)),
          0,
          ramp.length - 1,
        );
        const ch = ramp[charIndex] ?? ' ';

        if (useColor && ch !== ' ') {
          const ansiCode = rgbToAnsi256(r, g, b);
          row += `\x1b[38;5;${ansiCode}m${ch}`;
        } else {
          row += ch;
        }
      }
      if (useColor) {
        row += '\x1b[0m';
      }
      lines.push(row);
    }

    return {
      lines,
      text: lines.join('\n'),
      width,
      height,
      sourceWidth,
      sourceHeight,
      mode,
    };
  }
}
