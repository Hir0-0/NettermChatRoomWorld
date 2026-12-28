/**
 * REA Office Codec Provider: Pure TypeScript + node:zlib .docx (OpenXML) and .pdf (PDF 1.4)
 * import & export engine with zero external dependencies.
 *
 * Bugfixes applied:
 *  - .docx parser: normalizes ZIP path slashes/case, decodes numeric XML entities (&#231;, &#x2014;),
 *    and preserves <w:br/> & <w:tab/> inside paragraphs.
 *  - .pdf builder: maps common Unicode punctuation (•, –, —, ‘’, “”, …, €, ™) to real WinAnsiEncoding
 *    bytes (no more '?' bullets!) and wraps overlong unbroken tokens safely within page margins.
 *  - .pdf extractor: extracts BOTH `(text) Tj` AND `[(te) -15 (xt)] TJ` kerning arrays plus octal escapes,
 *    enabling text extraction from real-world Chrome/Word/LibreOffice/Google Docs PDFs.
 */

import zlib from 'node:zlib';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';

// ================= CRC-32 & MINIMAL ZIP ARCHIVER (STORE / DEFLATE) =================
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

interface ZipEntryInput {
  readonly name: string;
  readonly data: Buffer;
}

function buildZipArchive(entries: readonly ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed);
    const checksum = crc32(uncompressed);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(8, 8); // DEFLATE
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(checksum, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(uncompressed.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, compressed);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(checksum, 16);
    cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(uncompressed.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  let eocdOffset = -1;
  const minPos = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return result;

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let cdPos = buf.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries; i++) {
    if (cdPos + 46 > buf.length || buf.readUInt32LE(cdPos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(cdPos + 10);
    const compSize = buf.readUInt32LE(cdPos + 20);
    const nameLen = buf.readUInt16LE(cdPos + 28);
    const extraLen = buf.readUInt16LE(cdPos + 30);
    const commentLen = buf.readUInt16LE(cdPos + 32);
    const localOffset = buf.readUInt32LE(cdPos + 42);
    const rawName = buf.subarray(cdPos + 46, cdPos + 46 + nameLen).toString('utf8');
    const normalizedName = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    cdPos += 46 + nameLen + extraLen + commentLen;

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const slice = buf.subarray(dataStart, dataStart + compSize);

    try {
      if (method === 0) {
        result.set(normalizedName.toLowerCase(), Buffer.from(slice));
      } else if (method === 8) {
        result.set(normalizedName.toLowerCase(), zlib.inflateRawSync(slice));
      }
    } catch {
      // Skip malformed entry
    }
  }

  return result;
}

// ================= .DOCX BUILDER & PARSER =================
function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(str: string): string {
  return String(str || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function buildDocxBuffer(params: {
  readonly title: string;
  readonly paragraphs: readonly string[];
}): Buffer {
  const titleXml = params.title
    ? `<w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t xml:space="preserve">${escapeXml(params.title)}</w:t></w:r></w:p>`
    : '';

  const bodyParagraphs = params.paragraphs
    .map(
      (p) =>
        `<w:p><w:r><w:t xml:space="preserve">${escapeXml(p)}</w:t></w:r></w:p>`,
    )
    .join('');

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${titleXml}${bodyParagraphs}<w:sectPr/></w:body></w:document>`;

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

  const relsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  return buildZipArchive([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(relsXml, 'utf8') },
    { name: 'word/document.xml', data: Buffer.from(documentXml, 'utf8') },
  ]);
}

export function parseDocxBuffer(
  buf: Buffer,
): Result<{ readonly title: string; readonly paragraphs: readonly string[]; readonly text: string }, DomainError> {
  const entries = readZipEntries(buf);
  const docXmlBuf = entries.get('word/document.xml');
  if (!docXmlBuf) {
    return err(
      domainError('VALIDATION_ERROR', 'Arquivo .docx invalido (word/document.xml ausente).'),
    );
  }
  const xml = docXmlBuf.toString('utf8');
  const paragraphs: string[] = [];
  const pMatches = xml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) ?? [];
  for (const pChunk of pMatches) {
    // Preserve text runs, inline line breaks (<w:br/>), and tabs (<w:tab/>) in exact document order
    const tokenRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:br\b[^>]*\/>|<w:tab\b[^>]*\/>/g;
    let line = '';
    let tok: RegExpExecArray | null;
    while ((tok = tokenRegex.exec(pChunk)) !== null) {
      if (tok[1] !== undefined) {
        line += unescapeXml(tok[1]);
      } else if (tok[0].startsWith('<w:br')) {
        line += '\n';
      } else if (tok[0].startsWith('<w:tab')) {
        line += '\t';
      }
    }
    paragraphs.push(...line.split('\n'));
  }
  const title = paragraphs.find((p) => p.trim().length > 0)?.slice(0, 80) ?? 'Documento Importado';
  return ok({
    title,
    paragraphs,
    text: paragraphs.join('\n'),
  });
}

// ================= .PDF 1.4 BUILDER & TEXT EXTRACTOR =================
const UNICODE_TO_WINANSI: Readonly<Record<string, number>> = {
  '\u20AC': 0x80, // €
  '\u2026': 0x85, // …
  '\u2018': 0x91, // ‘
  '\u2019': 0x92, // ’
  '\u201C': 0x93, // “
  '\u201D': 0x94, // ”
  '\u2022': 0x95, // •
  '\u2013': 0x96, // –
  '\u2014': 0x97, // —
  '\u2122': 0x99, // ™
  '\u2192': 0x2d, // → fallback to '-' (paired cleanly below)
};

const WINANSI_TO_UNICODE: Readonly<Record<number, string>> = {
  0x80: '€',
  0x85: '…',
  0x91: '‘',
  0x92: '’',
  0x93: '“',
  0x94: '”',
  0x95: '•',
  0x96: '–',
  0x97: '—',
  0x99: '™',
};

function toPdfWinAnsi(str: string): string {
  let out = '';
  for (const ch of String(str || '')) {
    const code = ch.charCodeAt(0);
    if (ch === '\\' || ch === '(' || ch === ')') {
      out += `\\${ch}`;
    } else if (ch === '\t') {
      out += '    ';
    } else if (ch === '→') {
      out += '->';
    } else if (ch === '←') {
      out += '<-';
    } else if (ch === '↔') {
      out += '<->';
    } else if (UNICODE_TO_WINANSI[ch] !== undefined) {
      out += String.fromCharCode(UNICODE_TO_WINANSI[ch]!);
    } else if (code >= 32 && code <= 255) {
      out += ch;
    } else {
      out += '?';
    }
  }
  return out;
}

function unescapePdfString(rawStr: string): string {
  let out = '';
  for (let i = 0; i < rawStr.length; i++) {
    const ch = rawStr[i]!;
    if (ch === '\\' && i + 1 < rawStr.length) {
      const next = rawStr[i + 1]!;
      if (next === 'n') {
        out += '\n';
        i += 1;
      } else if (next === 'r') {
        out += '\r';
        i += 1;
      } else if (next === 't') {
        out += '\t';
        i += 1;
      } else if (next === '(' || next === ')' || next === '\\') {
        out += next;
        i += 1;
      } else if (next >= '0' && next <= '7') {
        const oct = rawStr.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? next;
        const byteVal = Number.parseInt(oct, 8) & 0xff;
        out += WINANSI_TO_UNICODE[byteVal] ?? String.fromCharCode(byteVal);
        i += oct.length;
      } else {
        out += next;
        i += 1;
      }
    } else {
      const code = ch.charCodeAt(0);
      out += WINANSI_TO_UNICODE[code] ?? ch;
    }
  }
  return out;
}

function wrapLine(text: string, maxChars = 84): string[] {
  const raw = String(text || '');
  if (raw.length <= maxChars) return [raw];
  const words = raw.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (w.length > maxChars) {
      if (cur) {
        lines.push(cur);
        cur = '';
      }
      for (let i = 0; i < w.length; i += maxChars) {
        const slice = w.slice(i, i + maxChars);
        if (slice.length === maxChars) lines.push(slice);
        else cur = slice;
      }
      continue;
    }
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur += ` ${w}`;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export function buildPdfBuffer(params: {
  readonly title: string;
  readonly lines: readonly string[];
}): Buffer {
  const wrapped: string[] = [];
  if (params.title) {
    wrapped.push(...wrapLine(params.title.toUpperCase(), 72), '');
  }
  for (const line of params.lines) {
    if (!line.trim()) {
      wrapped.push('');
    } else {
      wrapped.push(...wrapLine(line, 84));
    }
  }
  if (wrapped.length === 0) wrapped.push(' ');

  const LINES_PER_PAGE = 46;
  const pages: string[][] = [];
  for (let i = 0; i < wrapped.length; i += LINES_PER_PAGE) {
    pages.push(wrapped.slice(i, i + LINES_PER_PAGE));
  }

  const objects: string[] = [];
  const pageObjNums: number[] = [];

  for (let i = 0; i < pages.length; i++) {
    pageObjNums.push(4 + i * 2);
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`,
  );
  objects.push(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
  );

  pages.forEach((pageLines, idx) => {
    const pageObj = 4 + idx * 2;
    const contentObj = pageObj + 1;
    const streamCmds: string[] = ['BT', '/F1 11 Tf', '15 TL', '50 770 Td'];
    pageLines.forEach((line, lineIdx) => {
      const escaped = toPdfWinAnsi(line);
      if (lineIdx === 0) {
        streamCmds.push(`(${escaped}) Tj`);
      } else {
        streamCmds.push(`T* (${escaped}) Tj`);
      }
    });
    streamCmds.push('ET');
    const streamStr = streamCmds.join('\n');
    const streamLen = Buffer.byteLength(streamStr, 'latin1');

    objects.push(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentObj} 0 obj\n<< /Length ${streamLen} >>\nstream\n${streamStr}\nendstream\nendobj\n`,
    );
  });

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const offsets: number[] = [0];
  let cursor = chunks[0]!.length;

  for (const objStr of objects) {
    offsets.push(cursor);
    const b = Buffer.from(objStr, 'latin1');
    chunks.push(b);
    cursor += b.length;
  }

  const xrefPos = cursor;
  const xrefLines = [`xref`, `0 ${objects.length + 1}`, `0000000000 65535 f `];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]!).padStart(10, '0')} 00000 n `);
  }
  const trailer =
    `${xrefLines.join('\n')}\n` +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefPos}\n%%EOF\n`;
  chunks.push(Buffer.from(trailer, 'latin1'));

  return Buffer.concat(chunks);
}

export function extractTextFromPdfBuffer(
  buf: Buffer,
): Result<{ readonly text: string; readonly pageCount: number }, DomainError> {
  const header = buf.subarray(0, 8).toString('latin1');
  if (!header.startsWith('%PDF-')) {
    return err(domainError('VALIDATION_ERROR', 'Arquivo PDF invalido (cabecalho %PDF- ausente).'));
  }

  const raw = buf.toString('latin1');
  const pageMatches = raw.match(/\/Type\s*\/Page\b(?!s)/g) ?? [];
  const pageCount = Math.max(1, pageMatches.length);
  const extractedLines: string[] = [];

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    let content = match[1] ?? '';
    if (!content.includes('BT') && content.length > 4) {
      try {
        const inflated = zlib.inflateSync(Buffer.from(content, 'latin1'));
        content = inflated.toString('latin1');
      } catch {
        // Keep uncompressed stream as-is
      }
    }

    // Match both single-string `(...) Tj` and kerning-array `[ (...) -20 (...) ] TJ` operators
    const opRegex = /\(((?:\\.|[^\\)])*)\)\s*Tj|\[([\s\S]*?)\]\s*TJ/g;
    let op: RegExpExecArray | null;
    while ((op = opRegex.exec(content)) !== null) {
      if (op[1] !== undefined) {
        extractedLines.push(unescapePdfString(op[1]));
      } else if (op[2] !== undefined) {
        const arrayBody = op[2];
        const partRegex = /\(((?:\\.|[^\\)])*)\)|(-?\d+(?:\.\d+)?)/g;
        let line = '';
        let part: RegExpExecArray | null;
        while ((part = partRegex.exec(arrayBody)) !== null) {
          if (part[1] !== undefined) {
            line += unescapePdfString(part[1]);
          } else if (part[2] !== undefined && Number(part[2]) < -140) {
            line += ' ';
          }
        }
        if (line.length > 0) extractedLines.push(line);
      }
    }
  }

  return ok({
    text: extractedLines.join('\n').trim(),
    pageCount,
  });
}
