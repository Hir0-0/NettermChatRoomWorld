/**
 * Image-to-ASCII converter powered by Jimp (PNG, JPEG, BMP, GIF, TIFF;
 * WEBP images uploaded in the Web UI are normalized via native browser Canvas to PNG).
 *
 * Produces:
 *  - Monochrome ASCII art (classic NetTerm / Telnet compatible)
 *  - ANSI 256-color / truecolor ASCII art (modern terminal CLI)
 *  - Compact RLE-compressed colored ASCII stickers (WhatsApp-style Web UI & E2EE wire payload)
 */

import { Jimp } from 'jimp';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import type {
  AsciiCharsetMode,
  AsciiRenderOptions,
  AsciiRenderResult,
  ColoredAsciiSpan,
  ColoredAsciiStickerData,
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
const COMPACT_ASPECT_CORRECTION = 0.44;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function quantizeChannel(v: number): number {
  return clamp(Math.round(v / 16) * 16, 0, 255);
}

function rgbToHex(r: number, g: number, b: number): string {
  const qr = quantizeChannel(r).toString(16).padStart(2, '0');
  const qg = quantizeChannel(g).toString(16).padStart(2, '0');
  const qb = quantizeChannel(b).toString(16).padStart(2, '0');
  return `#${qr}${qg}${qb}`;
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

  async renderStickerBuffer(
    buffer: Buffer,
    options?: AsciiRenderOptions,
  ): Promise<Result<ColoredAsciiStickerData, DomainError>> {
    try {
      const image = await Jimp.fromBuffer(buffer);
      const rendered = this.convertJimpImage(image, {
        width: options?.width ?? 42,
        mode: options?.mode ?? 'blocks',
        compact: options?.compact ?? true,
        maxHeight: options?.maxHeight ?? 24,
        invert: options?.invert ?? false,
        color: false,
      });
      return ok({
        width: rendered.width,
        height: rendered.height,
        mode: rendered.mode,
        rows: rendered.coloredRows ?? [],
        plainText: rendered.text,
        ansiText: rendered.ansiText ?? rendered.text,
      });
    } catch (cause) {
      return err(
        domainError(
          'ASCII_DECODE_FAILED',
          'Nao foi possivel converter imagem em figurinha ASCII colorida',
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
    const mode: AsciiCharsetMode =
      options?.mode ?? (options?.compact ? 'compact' : 'standard');
    const isCompact = mode === 'compact' || options?.compact === true;

    const requestedWidth = options?.width ?? (isCompact ? 44 : 72);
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
    const ansiLines: string[] = [];
    const coloredRows: ColoredAsciiSpan[][] = [];

    for (let y = 0; y < height; y++) {
      let row = '';
      let ansiRow = '';
      const spans: ColoredAsciiSpan[] = [];
      let currentFg = '';
      let currentRun = '';

      const flushSpan = () => {
        if (currentRun.length > 0) {
          spans.push({ fg: currentFg, text: currentRun });
          currentRun = '';
        }
      };

      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const r = data[idx] ?? 0;
        const g = data[idx + 1] ?? 0;
        const b = data[idx + 2] ?? 0;
        const a = data[idx + 3] ?? 255;

        const alphaScale = a / 255;
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) * alphaScale;
        const normalized = invert ? 1 - lum / 255 : lum / 255;

        // For colored stickers, preserve visible character for saturated dark colors so colors stay vivid
        const charNorm =
          a < 32 ? 0 : Math.max(normalized, Math.max(r, g, b) > 45 ? 0.25 : normalized);
        const charIndex = clamp(
          Math.round((useColor ? normalized : normalized) * (ramp.length - 1)),
          0,
          ramp.length - 1,
        );
        const stickerCharIndex = clamp(
          Math.round(charNorm * (ramp.length - 1)),
          0,
          ramp.length - 1,
        );

        const ch = ramp[charIndex] ?? ' ';
        const stickerCh = a < 32 ? ' ' : (ramp[stickerCharIndex] ?? ' ');

        if (useColor && ch !== ' ') {
          const ansiCode = rgbToAnsi256(r, g, b);
          row += `\x1b[38;5;${ansiCode}m${ch}`;
        } else {
          row += ch;
        }

        // Build RLE colored spans for sticker UI
        const fg = stickerCh === ' ' ? '' : rgbToHex(r, g, b);
        if (fg !== currentFg) {
          flushSpan();
          currentFg = fg;
        }
        currentRun += stickerCh;

        // Build 24-bit ANSI line for CLI terminal sticker display
        if (stickerCh === ' ') {
          ansiRow += ' ';
        } else {
          ansiRow += `\x1b[38;2;${r};${g};${b}m${stickerCh}`;
        }
      }

      flushSpan();
      coloredRows.push(spans);
      if (useColor) {
        row += '\x1b[0m';
      }
      lines.push(row);
      ansiLines.push(`${ansiRow}\x1b[0m`);
    }

    return {
      lines,
      text: lines.join('\n'),
      width,
      height,
      sourceWidth,
      sourceHeight,
      mode,
      coloredRows,
      ansiText: ansiLines.join('\n'),
    };
  }
}
