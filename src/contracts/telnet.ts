/**
 * NetTerm / Telnet raw TCP stream sanitizer and line editor.
 * Handles Telnet IAC (0xFF) negotiation sequences, CRLF/CR/LF delimiters,
 * and interactive character-by-character backspace editing used by NetTerm.
 */

const TELNET_IAC = 0xff;
const TELNET_WILL = 0xfb;
const TELNET_WONT = 0xfc;
const TELNET_DO = 0xfd;
const TELNET_DONT = 0xfe;
const TELNET_SB = 0xfa;
const TELNET_SE = 0xf0;

export interface TelnetFeedResult {
  /** Complete submitted lines (trimmed of CR/LF) */
  readonly lines: readonly string[];
  /** Bytes to echo back to a character-mode legacy NetTerm terminal */
  readonly echoBytes: string;
}

/**
 * Stateful parser for a single legacy NetTerm/Telnet TCP socket.
 * Strips Telnet IAC negotiations cleanly so they never pollute chat messages.
 */
export class NetTermStreamParser {
  private iacState: 'normal' | 'iac' | 'iac-opt' | 'sb' | 'sb-iac' = 'normal';
  private lineBuffer = '';
  private lastWasCr = false;
  private readonly echoEnabled: boolean;
  private readonly maxLineLength: number;

  constructor(options?: { echo?: boolean; maxLineLength?: number }) {
    this.echoEnabled = options?.echo ?? true;
    this.maxLineLength = options?.maxLineLength ?? 4096;
  }

  feed(chunk: Buffer): TelnetFeedResult {
    const lines: string[] = [];
    let echo = '';

    // Filter out Telnet IAC protocol commands at byte level first
    const cleanBytes: number[] = [];
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i]!;
      switch (this.iacState) {
        case 'normal':
          if (b === TELNET_IAC) {
            this.iacState = 'iac';
          } else {
            cleanBytes.push(b);
          }
          break;
        case 'iac':
          if (b === TELNET_IAC) {
            // Escaped literal 0xFF
            cleanBytes.push(b);
            this.iacState = 'normal';
          } else if (
            b === TELNET_WILL ||
            b === TELNET_WONT ||
            b === TELNET_DO ||
            b === TELNET_DONT
          ) {
            this.iacState = 'iac-opt';
          } else if (b === TELNET_SB) {
            this.iacState = 'sb';
          } else {
            // 2-byte Telnet command (NOP, BRK, etc.)
            this.iacState = 'normal';
          }
          break;
        case 'iac-opt':
          this.iacState = 'normal';
          break;
        case 'sb':
          if (b === TELNET_IAC) {
            this.iacState = 'sb-iac';
          }
          break;
        case 'sb-iac':
          if (b === TELNET_SE) {
            this.iacState = 'normal';
          } else if (b !== TELNET_IAC) {
            this.iacState = 'sb';
          }
          break;
      }
    }

    const text = Buffer.from(cleanBytes).toString('utf8');
    // Character-mode clients like NetTerm send 1-2 chars per packet; line-mode clients send full lines ending with \r\n or \n.
    const isSingleCharBurst = text.length <= 2 && !text.includes('\n') && !text.includes('\r');

    for (const ch of text) {
      if (ch === '\r') {
        this.lastWasCr = true;
        lines.push(this.lineBuffer);
        this.lineBuffer = '';
        if (this.echoEnabled && isSingleCharBurst) {
          echo += '\r\n';
        }
        continue;
      }
      if (ch === '\n') {
        if (this.lastWasCr) {
          this.lastWasCr = false;
          continue;
        }
        lines.push(this.lineBuffer);
        this.lineBuffer = '';
        continue;
      }
      this.lastWasCr = false;

      if (ch === '\b' || ch === '\x7f') {
        if (this.lineBuffer.length > 0) {
          this.lineBuffer = this.lineBuffer.slice(0, -1);
          if (this.echoEnabled) {
            echo += '\b \b';
          }
        }
        continue;
      }

      if (ch === '\u0000') {
        // Telnet CR NUL padding
        continue;
      }

      // Accept printable ASCII and Unicode characters (Portuguese accents, etc.)
      const code = ch.charCodeAt(0);
      if (code >= 0x20 && this.lineBuffer.length < this.maxLineLength) {
        this.lineBuffer += ch;
        if (this.echoEnabled && isSingleCharBurst) {
          echo += ch;
        }
      }
    }

    return { lines, echoBytes: echo };
  }

  getPendingBuffer(): string {
    return this.lineBuffer;
  }
}

/**
 * Strip ANSI escape sequences for plain legacy terminals or log files.
 */
export function stripAnsi(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}
