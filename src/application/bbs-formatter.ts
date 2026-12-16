/**
 * Retro BBS / NetTerm terminal formatting helpers.
 * Uses clean 78-column ASCII frames compatible with NetTerm, Telnet, and modern terminals.
 */

import type {
  AnsiColorName,
  CryptoSessionSnapshot,
  FileTransferProgress,
  RoomUserSummary,
} from '../domain/types.js';

const ANSI_CODES: Record<AnsiColorName | 'gray' | 'bold' | 'reset', string> = {
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  magenta: '\x1b[35m',
  blue: '\x1b[34m',
  red: '\x1b[31m',
  white: '\x1b[37m',
  gray: '\x1b[90m',
  bold: '\x1b[1m',
  reset: '\x1b[0m',
};

export function colorize(
  text: string,
  color: AnsiColorName | 'gray' | 'bold',
  enabled = true,
): string {
  if (!enabled) return text;
  return `${ANSI_CODES[color]}${text}${ANSI_CODES.reset}`;
}

export function formatTime(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatProgressBar(progress: FileTransferProgress, barWidth = 22): string {
  const filled = Math.round((progress.percent / 100) * barWidth);
  const empty = Math.max(0, barWidth - filled);
  const bar = `${'#'.repeat(filled)}${'-'.repeat(empty)}`;
  const dirLabel = progress.direction === 'send' ? 'ENVIO' : 'RECEB';
  return `[${dirLabel}] ${progress.fileName} [${bar}] ${String(progress.percent).padStart(3)}% (${formatBytes(progress.transferredBytes)}/${formatBytes(progress.totalBytes)})`;
}

export function renderBbsBanner(params: {
  title: string;
  modeLabel: string;
  nick: string;
  fingerprint: string | null;
  e2eeActive: boolean;
  ansi?: boolean;
  crlf?: boolean;
}): string {
  const nl = params.crlf ? '\r\n' : '\n';
  const a = params.ansi ?? true;
  const top = colorize('==============================================================================', 'cyan', a);
  const mid = colorize('------------------------------------------------------------------------------', 'cyan', a);
  const statusLine = params.e2eeActive
    ? colorize('[E2EE ATIVO] CifraChain Hibrido: ECDH P-256 + ML-KEM-768 + ML-DSA-65 + AES-256-GCM', 'green', a)
    : colorize('[!] MODO LEGADO NETTERM (TEXTO PLANO): Cliente sem suporte E2EE CifraChain', 'yellow', a);

  const lines = [
    top,
    `${colorize('[+]', 'cyan', a)} ${colorize(params.title.padEnd(70), 'bold', a)} ${colorize('[+]', 'cyan', a)}`,
    top,
    ` Modo     : ${params.modeLabel}`,
    ` Nick     : ${params.nick}`,
    ` Identid. : ${params.fingerprint ?? 'N/A (cliente legado sem par de chaves PQC)'}`,
    ` Seguranca: ${statusLine}`,
    mid,
    ' Comandos : /help | /nick | /users | /msg | /send | /ascii | /crypto | /quit',
    mid,
  ];
  return lines.join(nl) + nl;
}

export function renderHelpBox(params: {
  role: 'server-legacy' | 'client' | 'p2p';
  ansi?: boolean;
  crlf?: boolean;
}): string {
  const nl = params.crlf ? '\r\n' : '\n';
  const a = params.ansi ?? true;
  const h = (cmd: string, desc: string) => `  ${colorize(cmd.padEnd(32), 'cyan', a)} ${desc}`;
  const lines = [
    colorize('--- GUIA DE COMANDOS (NETTERM / CIFRACHAIN P2P) ---', 'yellow', a),
    h('/nick <apelido>', 'Altera seu apelido na sala/rede'),
    h('/users', 'Lista usuarios/peers conectados e status E2EE'),
    h('/msg <nick> <mensagem>', 'Envia mensagem privada (E2EE CCHY1 entre nos compativeis)'),
    h('/crypto [verify <nick>]', 'Inspeciona cifra ativa, fingerprint e safety number'),
    h('/history [n]', 'Exibe as ultimas N mensagens do historico local'),
    h('/color <cor>', 'Altera a cor do nick (cyan, green, yellow, magenta, blue, red, white)'),
    h('/clear', 'Limpa a tela do terminal'),
  ];

  if (params.role !== 'server-legacy') {
    lines.push(
      h('/send <arquivo> [nick]', 'Envia arquivo E2EE com SHA-256 e barra de progresso'),
      h('/ascii <imagem> [larg] [modo]', 'Converte imagem local para ASCII (standard|detailed|blocks|compact)'),
      h('/ascii-send <img.> [larg] [modo]', 'Converte imagem para ASCII e envia na sala/peers'),
    );
  }
  if (params.role === 'p2p') {
    lines.push(
      h('/connect <ip>:<porta>', 'Conecta diretamente a um peer (Hamachi/VPN/LAN) sem servidor central'),
    );
  }
  lines.push(
    h('/help', 'Mostra esta ajuda'),
    h('/quit', 'Encerra a sessao'),
    colorize('---------------------------------------------------', 'yellow', a),
  );
  return lines.join(nl) + nl;
}

export function renderUsersTable(
  users: readonly RoomUserSummary[],
  hasLegacyClients: boolean,
  options?: { ansi?: boolean; crlf?: boolean },
): string {
  const nl = options?.crlf ? '\r\n' : '\n';
  const a = options?.ansi ?? true;
  const lines: string[] = [
    colorize(`--- USUARIOS / PEERS ONLINE (${users.length}) ---`, 'yellow', a),
  ];
  if (users.length === 0) {
    lines.push('  (nenhum peer conectado no momento)');
  } else {
    for (const u of users) {
      const badge =
        u.transportMode === 'cifrachain-e2ee'
          ? colorize(u.verified ? '[E2EE VERIFICADO]' : '[E2EE PQC]', 'green', a)
          : colorize('[LEGADO / PLANO]', 'yellow', a);
      const fp = u.fingerprint ? u.fingerprint.slice(0, 19) : 'sem-chave';
      lines.push(`  * ${u.nick.padEnd(18)} ${badge}  fp:${fp}`);
    }
  }
  if (hasLegacyClients) {
    lines.push(
      colorize(
        '  [!] Aviso: ha cliente(s) legado(s) NetTerm sem E2EE na sala. Use /msg <nick-e2ee> para sigilo ponta a ponta.',
        'yellow',
        a,
      ),
    );
  }
  lines.push(colorize('-----------------------------------------', 'yellow', a));
  return lines.join(nl) + nl;
}

export function renderCryptoInspection(params: {
  localNick: string;
  localFingerprint: string | null;
  sessions: readonly { peerNick: string; snapshot: CryptoSessionSnapshot }[];
  legacyMode?: boolean;
  ansi?: boolean;
  crlf?: boolean;
}): string {
  const nl = params.crlf ? '\r\n' : '\n';
  const a = params.ansi ?? true;
  const lines: string[] = [
    colorize('=== INSPECAO CRIPTOGRAFICA (CIFRACHAIN P2P) ===', 'magenta', a),
    ` Identidade Local : ${params.localNick}`,
    ` Fingerprint      : ${params.localFingerprint ?? 'N/A (modo legado sem chaves)'}`,
    ' Padroes          : NIST FIPS 203 (ML-KEM-768) + FIPS 204 (ML-DSA-65) + ECDH P-256 + AES-256-GCM',
  ];

  if (params.legacyMode) {
    lines.push(
      colorize(
        ' Estado           : [!] MODO LEGADO (NetTerm/Telnet em texto plano - SEM E2EE)',
        'yellow',
        a,
      ),
      ' Recomendacao     : Use o cliente CLI (npm run client ou npm run p2p) para E2EE completo.',
    );
  } else if (params.sessions.length === 0) {
    lines.push(' Sessoes Ativas   : Nenhuma sessao P2P estabelecida ainda.');
  } else {
    lines.push(` Sessoes Ativas   : ${params.sessions.length}`);
    for (const { peerNick, snapshot } of params.sessions) {
      const trust = snapshot.verified
        ? colorize('VERIFICADO', 'green', a)
        : colorize('NAO VERIFICADO (use /crypto verify ' + peerNick + ')', 'yellow', a);
      lines.push(
        `  - Peer: ${peerNick} | Sessao: ${snapshot.sessionId}`,
        `    Cifra        : ${snapshot.algorithmLabel}`,
        `    FP Remoto    : ${snapshot.remoteFingerprint ?? 'N/A'}`,
        `    Safety Number: ${snapshot.safetyNumber ?? 'N/A'} [${trust}]`,
        `    Frames TX/RX : ${snapshot.txSeq} / ${snapshot.rxSeq} (anti-replay ativo)`,
      );
    }
  }
  lines.push(colorize('===============================================', 'magenta', a));
  return lines.join(nl) + nl;
}
