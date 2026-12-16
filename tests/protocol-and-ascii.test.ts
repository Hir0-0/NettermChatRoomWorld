import { Jimp } from 'jimp';
import { describe, expect, it } from 'vitest';
import { parseCommandLine } from '../src/application/command-parser.js';
import { NetTermStreamParser } from '../src/contracts/telnet.js';
import { JimpAsciiConverter } from '../src/providers/ascii/jimp-ascii-converter.js';

describe('NetTermStreamParser (Telnet / BBS compatibility)', () => {
  it('strips Telnet IAC negotiation bytes and handles character echo + backspace', () => {
    const parser = new NetTermStreamParser({ echo: true });
    // Telnet IAC WILL ECHO + IAC DO SGA + subnegotiation + "olax\b\r\n"
    const iacNegotiation = Buffer.from([
      0xff, 0xfb, 0x01,
      0xff, 0xfd, 0x03,
      0xff, 0xfa, 0x18, 0x00, 0x41, 0xff, 0xf0,
    ]);
    expect(parser.feed(iacNegotiation).lines).toEqual([]);

    parser.feed(Buffer.from('o'));
    parser.feed(Buffer.from('l'));
    parser.feed(Buffer.from('a'));
    parser.feed(Buffer.from('x'));
    const bs = parser.feed(Buffer.from('\x7f'));
    expect(bs.echoBytes).toBe('\b \b');

    const enter = parser.feed(Buffer.from('\r\n'));
    expect(enter.lines).toEqual(['ola']);
  });
});

describe('parseCommandLine', () => {
  it('parses chat commands and quoted paths accurately', () => {
    expect(parseCommandLine('/nick alice')).toEqual({ type: 'nick', newNick: 'alice' });
    expect(parseCommandLine('/msg bob oi tudo bem')).toEqual({
      type: 'msg',
      targetNick: 'bob',
      text: 'oi tudo bem',
    });
    expect(parseCommandLine('/send "minha foto.png" alice')).toEqual({
      type: 'send',
      filePath: 'minha foto.png',
      targetNick: 'alice',
    });
    expect(parseCommandLine('/ascii logo.png 50 compact')).toEqual({
      type: 'ascii',
      filePath: 'logo.png',
      width: 50,
      mode: 'compact',
      compact: true,
      broadcast: false,
      sticker: false,
    });
    expect(parseCommandLine('/sticker foto.webp 40 blocks')).toEqual({
      type: 'ascii',
      filePath: 'foto.webp',
      width: 40,
      mode: 'blocks',
      compact: true,
      broadcast: true,
      sticker: true,
    });
    expect(parseCommandLine('/status No Atelie')).toEqual({
      type: 'status',
      status: 'No Atelie',
    });
    expect(parseCommandLine('/badge DEV')).toEqual({
      type: 'badge',
      badge: 'DEV',
    });
    expect(parseCommandLine('/connect 25.10.20.30:4040')).toEqual({
      type: 'connect',
      host: '25.10.20.30',
      port: 4040,
    });
    expect(parseCommandLine('/crypto verify bob')).toEqual({
      type: 'crypto',
      subcommand: 'verify',
      targetNick: 'bob',
    });
  });
});

describe('JimpAsciiConverter', () => {
  it('converts a real PNG buffer to ASCII art in standard, blocks, and compact modes', async () => {
    const img = new Jimp({ width: 64, height: 64, color: 0x000000ff });
    for (let y = 16; y < 48; y++) {
      for (let x = 16; x < 48; x++) {
        img.setPixelColor(0xffffffff, x, y);
      }
    }
    const pngBuffer = await img.getBuffer('image/png');

    const converter = new JimpAsciiConverter();
    const stdRes = await converter.renderImageBuffer(pngBuffer, { width: 40, mode: 'standard' });
    expect(stdRes.ok).toBe(true);
    if (stdRes.ok) {
      expect(stdRes.value.width).toBe(40);
      expect(stdRes.value.lines.length).toBeGreaterThanOrEqual(8);
      expect(stdRes.value.text).toContain('@');
      expect(stdRes.value.text).toContain(' ');
    }

    const compactRes = await converter.renderImageBuffer(pngBuffer, { compact: true, width: 32 });
    expect(compactRes.ok).toBe(true);
    if (compactRes.ok) {
      expect(compactRes.value.mode).toBe('compact');
      expect(compactRes.value.width).toBe(32);
      expect(compactRes.value.height).toBeLessThanOrEqual(22);
    }

    const blocksRes = await converter.renderImageBuffer(pngBuffer, { width: 32, mode: 'blocks' });
    expect(blocksRes.ok).toBe(true);
    if (blocksRes.ok) {
      expect(blocksRes.value.text).toContain('█');
    }
  });
});
