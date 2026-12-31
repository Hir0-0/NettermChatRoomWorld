/**
 * Zero-dependency CLI argument parser for server, client, p2p, ascii, and keygen subcommands.
 */

import type { AsciiCharsetMode, WebOsProfile } from '../domain/types.js';

export type CliCommand =
  | {
      readonly command: 'server';
      readonly host: string;
      readonly port: number;
      readonly roomName: string;
      readonly strictE2ee: boolean;
      readonly identityPath?: string;
      readonly historyPath?: string;
      readonly enableHistory: boolean;
      readonly ansiColors: boolean;
    }
  | {
      readonly command: 'client';
      readonly host: string;
      readonly port: number;
      readonly nick: string;
      readonly downloadsDir?: string;
      readonly identityPath?: string;
      readonly historyPath?: string;
      readonly enableHistory: boolean;
      readonly ansiColors: boolean;
    }
  | {
      readonly command: 'p2p';
      readonly host: string;
      readonly port: number;
      readonly nick: string;
      readonly peers: readonly { host: string; port: number }[];
      readonly strictE2ee: boolean;
      readonly downloadsDir?: string;
      readonly identityPath?: string;
      readonly historyPath?: string;
      readonly enableHistory: boolean;
      readonly ansiColors: boolean;
    }
  | {
      readonly command: 'ascii';
      readonly filePath: string;
      readonly width?: number;
      readonly mode?: AsciiCharsetMode;
      readonly compact: boolean;
      readonly invert: boolean;
      readonly color: boolean;
    }
  | {
      readonly command: 'ui';
      readonly uiHost: string;
      readonly uiPort: number;
      readonly profile: WebOsProfile;
      readonly nick?: string;
      readonly downloadsDir?: string;
      readonly identityPath?: string;
      readonly historyPath?: string;
    }
  | {
      readonly command: 'keygen';
      readonly outPath: string;
    }
  | {
      readonly command: 'help';
    };

function parseHostPort(raw: string): { host: string; port: number } {
  const trimmed = raw.trim();
  if (trimmed.includes(':')) {
    const idx = trimmed.lastIndexOf(':');
    const host = trimmed.slice(0, idx).replace(/^\[|\]$/g, '');
    const port = Number.parseInt(trimmed.slice(idx + 1), 10);
    return { host, port: Number.isFinite(port) ? port : 4040 };
  }
  return { host: trimmed, port: 4040 };
}

export function parseCliArgs(argv: readonly string[]): CliCommand {
  const [sub, ...rest] = argv;
  if (!sub || sub === 'help' || sub === '--help' || sub === '-h') {
    return { command: 'help' };
  }

  const flags = new Map<string, string[]>();
  const positionals: string[] = [];

  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]!;
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) {
        const key = token.slice(2, eqIdx);
        const val = token.slice(eqIdx + 1);
        const list = flags.get(key) ?? [];
        list.push(val);
        flags.set(key, list);
      } else {
        const key = token.slice(2);
        const next = rest[i + 1];
        if (next && !next.startsWith('--')) {
          const list = flags.get(key) ?? [];
          list.push(next);
          flags.set(key, list);
          i += 1;
        } else {
          const list = flags.get(key) ?? [];
          list.push('true');
          flags.set(key, list);
        }
      }
    } else {
      positionals.push(token);
    }
  }

  const getOne = (key: string): string | undefined => flags.get(key)?.[0];
  const hasFlag = (key: string): boolean => flags.has(key);
  const parsePort = (fallback: number, flagName = 'port'): number => {
    const raw = getOne(flagName);
    if (!raw) return fallback;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 65535 ? parsed : fallback;
  };

  switch (sub.toLowerCase()) {
    case 'ui': {
      const rawProfile = (getOne('profile') ?? process.env.ADAO_PROFILE ?? 'personal').toLowerCase();
      const profile: WebOsProfile = rawProfile === 'business' ? 'business' : 'personal';
      return {
        command: 'ui',
        uiHost: getOne('ui-host') ?? getOne('host') ?? '0.0.0.0',
        uiPort: parsePort(3000, flags.has('ui-port') ? 'ui-port' : 'port'),
        profile,
        nick: getOne('nick'),
        downloadsDir: getOne('downloads'),
        identityPath: getOne('identity'),
        historyPath: getOne('history-file'),
      };
    }

    case 'server':
      return {
        command: 'server',
        host: getOne('host') ?? '0.0.0.0',
        port: parsePort(4040),
        roomName: getOne('room') ?? 'Sala Adao CifraChain',
        strictE2ee: hasFlag('strict-e2ee'),
        identityPath: getOne('identity'),
        historyPath: getOne('history-file'),
        enableHistory: !hasFlag('no-history'),
        ansiColors: !hasFlag('no-color'),
      };

    case 'client':
      return {
        command: 'client',
        host: getOne('host') ?? '127.0.0.1',
        port: parsePort(4040),
        nick: getOne('nick') ?? `peer_${Math.floor(100 + Math.random() * 900)}`,
        downloadsDir: getOne('downloads'),
        identityPath: getOne('identity'),
        historyPath: getOne('history-file'),
        enableHistory: !hasFlag('no-history'),
        ansiColors: !hasFlag('no-color'),
      };

    case 'p2p': {
      const peerFlags = flags.get('peer') ?? [];
      const peers = peerFlags.map(parseHostPort).filter((p) => p.host.length > 0);
      return {
        command: 'p2p',
        host: getOne('host') ?? '0.0.0.0',
        port: parsePort(4040),
        nick: getOne('nick') ?? `node_${Math.floor(100 + Math.random() * 900)}`,
        peers,
        strictE2ee: hasFlag('strict-e2ee'),
        downloadsDir: getOne('downloads'),
        identityPath: getOne('identity'),
        historyPath: getOne('history-file'),
        enableHistory: !hasFlag('no-history'),
        ansiColors: !hasFlag('no-color'),
      };
    }

    case 'ascii': {
      const filePath = positionals[0] ?? getOne('file') ?? '';
      const widthRaw = getOne('width');
      const width = widthRaw ? Number.parseInt(widthRaw, 10) : undefined;
      const mode = getOne('mode') as AsciiCharsetMode | undefined;
      return {
        command: 'ascii',
        filePath,
        width: width && Number.isFinite(width) ? width : undefined,
        mode,
        compact: hasFlag('compact'),
        invert: hasFlag('invert'),
        color: hasFlag('color'),
      };
    }

    case 'keygen':
      return {
        command: 'keygen',
        outPath: getOne('out') ?? '.netterm-chat/identity.json',
      };

    default:
      return { command: 'help' };
  }
}

export function renderCliUsage(): string {
  return [
    '==============================================================================',
    '  ADAO :: WEB OS PESSOAL + COMMS P2P HIBRIDO POS-QUANTICO (REA)',
    '==============================================================================',
    'Uso:',
    '  npm run webos-personal -- [--ui-port 3000] [--nick <apelido>]',
    '  npm run webos-business -- [--ui-port 3000] [--nick <apelido>]',
    '  npm run ui             -- [--profile personal|business] [--ui-port 3000] [--nick <apelido>]',
    '  npm run server         -- [--host 0.0.0.0] [--port 4040] [--room "Nome"] [--strict-e2ee]',
    '  npm run client         -- --host <IP> [--port 4040] [--nick <apelido>]',
    '  npm run p2p            -- [--host 0.0.0.0] [--port 4040] [--nick <apelido>] [--peer <IP:PORTA>]',
    '  npm run ascii          -- <imagem.png> [--width 72] [--mode standard|detailed|blocks|compact] [--compact] [--color]',
    '  npm run keygen         -- [--out .netterm-chat/identity.json]',
    '',
    'Exemplos:',
    '  1) Adao Web OS (Uso Pessoal completo — PC + Celular na LAN):',
    '     npm run webos-personal -- --ui-port 3000',
    '  2) Adao Web OS (Perfil Foco / Produtividade — mesmo binario):',
    '     npm run webos-business -- --ui-port 3000',
    '  3) Servidor TCP (compativel com clientes E2EE CifraChain e terminais legados BBS/NetTerm):',
    '     npm run server -- --port 4040',
    '  4) Modo Hamachi / P2P Direto (sem servidor central):',
    '     Peer A: npm run p2p -- --port 4040 --nick alice',
    '     Peer B: npm run p2p -- --port 4041 --nick bob --peer 25.10.20.30:4040',
    '==============================================================================',
  ].join('\n');
}
