/**
 * Pure terminal command parser shared across server (NetTerm legacy),
 * E2EE client, and Direct P2P / Hamachi modes.
 */

import type { AsciiCharsetMode } from '../domain/types.js';

export type ParsedCommand =
  | { readonly type: 'help' }
  | { readonly type: 'nick'; readonly newNick: string }
  | { readonly type: 'status'; readonly status: string }
  | { readonly type: 'badge'; readonly badge: string }
  | { readonly type: 'avatar'; readonly avatar: string }
  | { readonly type: 'users' }
  | { readonly type: 'msg'; readonly targetNick: string; readonly text: string }
  | { readonly type: 'send'; readonly filePath: string; readonly targetNick?: string }
  | {
      readonly type: 'ascii';
      readonly filePath: string;
      readonly width?: number;
      readonly mode?: AsciiCharsetMode;
      readonly compact?: boolean;
      readonly broadcast: boolean;
      readonly sticker?: boolean;
    }
  | { readonly type: 'crypto'; readonly subcommand?: 'verify'; readonly targetNick?: string }
  | { readonly type: 'connect'; readonly host: string; readonly port: number }
  | { readonly type: 'history'; readonly limit: number }
  | { readonly type: 'color'; readonly colorName: string }
  | { readonly type: 'clear' }
  | { readonly type: 'quit' }
  | { readonly type: 'unknown'; readonly command: string }
  | { readonly type: 'chat'; readonly text: string };

const ASCII_MODES = new Set<AsciiCharsetMode>(['standard', 'detailed', 'blocks', 'compact']);

/** Tokenizes arguments preserving quoted file paths like `/send "minha foto.png" alice` */
function splitArgs(input: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        args.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) args.push(current);
  return args;
}

export function parseCommandLine(rawInput: string): ParsedCommand {
  const trimmed = rawInput.trim();
  if (!trimmed.startsWith('/')) {
    return { type: 'chat', text: trimmed };
  }

  const firstSpace = trimmed.search(/\s/);
  const cmd = (firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace)).toLowerCase();
  const rest = firstSpace === -1 ? '' : trimmed.slice(firstSpace + 1).trim();

  switch (cmd) {
    case '/help':
    case '/ajuda':
      return { type: 'help' };

    case '/nick':
    case '/alias':
      return { type: 'nick', newNick: rest };

    case '/status':
    case '/bio':
      return { type: 'status', status: rest };

    case '/badge':
    case '/tag':
      return { type: 'badge', badge: rest };

    case '/avatar':
    case '/icone':
      return { type: 'avatar', avatar: rest };

    case '/users':
    case '/peers':
    case '/lista':
      return { type: 'users' };

    case '/msg':
    case '/pm':
    case '/w': {
      const idx = rest.search(/\s/);
      if (idx === -1) {
        return { type: 'msg', targetNick: rest, text: '' };
      }
      return {
        type: 'msg',
        targetNick: rest.slice(0, idx).trim(),
        text: rest.slice(idx + 1).trim(),
      };
    }

    case '/send':
    case '/enviar': {
      const args = splitArgs(rest);
      return {
        type: 'send',
        filePath: args[0] ?? '',
        targetNick: args[1],
      };
    }

    case '/ascii':
    case '/ascii-send':
    case '/sticker':
    case '/figurinha': {
      const args = splitArgs(rest);
      const filePath = args[0] ?? '';
      let width: number | undefined;
      let mode: AsciiCharsetMode | undefined;
      let compact = false;

      for (const token of args.slice(1)) {
        const lower = token.toLowerCase();
        if (lower === '--compact' || lower === 'compact') {
          compact = true;
          mode = 'compact';
        } else if (ASCII_MODES.has(lower as AsciiCharsetMode)) {
          mode = lower as AsciiCharsetMode;
        } else if (/^\d+$/.test(token)) {
          width = Number.parseInt(token, 10);
        }
      }

      const isSticker = cmd === '/sticker' || cmd === '/figurinha';
      return {
        type: 'ascii',
        filePath,
        width,
        mode,
        compact: compact || isSticker,
        broadcast: cmd === '/ascii-send' || isSticker,
        sticker: isSticker,
      };
    }

    case '/crypto':
    case '/seguranca': {
      const args = splitArgs(rest);
      if (args[0]?.toLowerCase() === 'verify' && args[1]) {
        return { type: 'crypto', subcommand: 'verify', targetNick: args[1] };
      }
      return { type: 'crypto' };
    }

    case '/connect':
    case '/conectar': {
      const args = splitArgs(rest);
      const target = args[0] ?? '';
      if (target.includes(':')) {
        const lastColon = target.lastIndexOf(':');
        const host = target.slice(0, lastColon).replace(/^\[|\]$/g, '');
        const port = Number.parseInt(target.slice(lastColon + 1), 10);
        return { type: 'connect', host, port: Number.isFinite(port) ? port : 4040 };
      }
      const port = args[1] ? Number.parseInt(args[1], 10) : 4040;
      return { type: 'connect', host: target, port: Number.isFinite(port) ? port : 4040 };
    }

    case '/history':
    case '/historico': {
      const n = Number.parseInt(rest, 10);
      return { type: 'history', limit: Number.isFinite(n) && n > 0 ? Math.min(n, 200) : 20 };
    }

    case '/color':
    case '/cor':
      return { type: 'color', colorName: rest.toLowerCase() };

    case '/clear':
    case '/limpar':
      return { type: 'clear' };

    case '/quit':
    case '/exit':
    case '/sair':
      return { type: 'quit' };

    default:
      return { type: 'unknown', command: cmd };
  }
}
