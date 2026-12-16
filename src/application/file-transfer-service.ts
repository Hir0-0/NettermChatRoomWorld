/**
 * Chunked E2EE file transfer orchestrator with SHA-256 integrity checks,
 * progress reporting, safe persistence, and automatic ASCII rendering for images.
 */

import crypto from 'node:crypto';
import {
  DEFAULT_FILE_CHUNK_BYTES,
  type AppPayload,
} from '../contracts/protocol.js';
import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';
import {
  detectMimeHint,
  isImageFileName,
  type AsciiRenderResult,
  type FileTransferMetadata,
  type FileTransferProgress,
} from '../domain/types.js';
import type {
  AsciiConverterPort,
  CryptoProviderPort,
  FileStorePort,
} from '../ports/index.js';

interface IncomingTransferState {
  readonly metadata: FileTransferMetadata;
  readonly chunks: Map<number, Buffer>;
  receivedBytes: number;
}

export interface CompletedIncomingFile {
  readonly metadata: FileTransferMetadata;
  readonly savedPath: string;
  readonly sha256Verified: boolean;
  readonly asciiPreview?: AsciiRenderResult;
}

export class FileTransferService {
  private readonly incoming = new Map<string, IncomingTransferState>();
  private readonly crypto: CryptoProviderPort;
  private readonly fileStore: FileStorePort;
  private readonly asciiConverter: AsciiConverterPort;

  constructor(deps: {
    crypto: CryptoProviderPort;
    fileStore: FileStorePort;
    asciiConverter: AsciiConverterPort;
  }) {
    this.crypto = deps.crypto;
    this.fileStore = deps.fileStore;
    this.asciiConverter = deps.asciiConverter;
  }

  async sendFile(params: {
    filePath: string;
    senderNick: string;
    targetNick?: string;
    emitPayload: (payload: AppPayload) => Result<true, DomainError>;
    onProgress?: (progress: FileTransferProgress) => void;
    chunkSize?: number;
  }): Promise<Result<FileTransferMetadata, DomainError>> {
    const fileRes = await this.fileStore.readFile(params.filePath);
    if (!fileRes.ok) return fileRes;

    const { fileName, data } = fileRes.value;
    const chunkSize = params.chunkSize ?? DEFAULT_FILE_CHUNK_BYTES;
    const totalBytes = data.length;
    const totalChunks = Math.max(1, Math.ceil(totalBytes / chunkSize));
    const sha256 = this.crypto.sha256Hex(data);
    const transferId = crypto.randomBytes(6).toString('hex');
    const isImage = isImageFileName(fileName);
    const mimeHint = detectMimeHint(fileName);

    const metadata: FileTransferMetadata = {
      transferId,
      fileName,
      totalBytes,
      totalChunks,
      sha256,
      mimeHint,
      isImage,
      senderNick: params.senderNick,
      targetNick: params.targetNick,
    };

    const startRes = params.emitPayload({
      kind: 'file_start',
      ...metadata,
    });
    if (!startRes.ok) return startRes;

    let transferredBytes = 0;
    for (let index = 0; index < totalChunks; index++) {
      const slice = data.subarray(index * chunkSize, (index + 1) * chunkSize);
      const chunkRes = params.emitPayload({
        kind: 'file_chunk',
        transferId,
        index,
        dataB64: slice.toString('base64'),
      });
      if (!chunkRes.ok) return chunkRes;

      transferredBytes += slice.length;
      const percent =
        totalBytes === 0 ? 100 : Math.min(100, Math.round((transferredBytes / totalBytes) * 100));
      params.onProgress?.({
        transferId,
        fileName,
        direction: 'send',
        completedChunks: index + 1,
        totalChunks,
        transferredBytes,
        totalBytes,
        percent,
      });
    }

    const completeRes = params.emitPayload({
      kind: 'file_complete',
      transferId,
      sha256,
    });
    if (!completeRes.ok) return completeRes;

    return ok(metadata);
  }

  handleFileStart(
    payload: Extract<AppPayload, { kind: 'file_start' }>,
  ): Result<FileTransferMetadata, DomainError> {
    if (payload.totalChunks <= 0 || payload.totalBytes < 0) {
      return err(domainError('FILE_TRANSFER_INVALID', 'Metadados de transferencia invalidos'));
    }
    const metadata: FileTransferMetadata = {
      transferId: payload.transferId,
      fileName: payload.fileName,
      totalBytes: payload.totalBytes,
      totalChunks: payload.totalChunks,
      sha256: payload.sha256,
      mimeHint: payload.mimeHint,
      isImage: payload.isImage,
      senderNick: payload.senderNick,
      targetNick: payload.targetNick,
    };
    this.incoming.set(payload.transferId, {
      metadata,
      chunks: new Map(),
      receivedBytes: 0,
    });
    return ok(metadata);
  }

  handleFileChunk(
    payload: Extract<AppPayload, { kind: 'file_chunk' }>,
  ): Result<FileTransferProgress, DomainError> {
    const state = this.incoming.get(payload.transferId);
    if (!state) {
      return err(
        domainError('FILE_TRANSFER_INVALID', `Transferencia desconhecida: ${payload.transferId}`),
      );
    }
    if (payload.index < 0 || payload.index >= state.metadata.totalChunks) {
      return err(domainError('FILE_TRANSFER_INVALID', `Indice de chunk invalido: ${payload.index}`));
    }
    const chunkBuf = Buffer.from(payload.dataB64, 'base64');
    if (!state.chunks.has(payload.index)) {
      state.receivedBytes += chunkBuf.length;
    }
    state.chunks.set(payload.index, chunkBuf);

    const percent =
      state.metadata.totalBytes === 0
        ? 100
        : Math.min(100, Math.round((state.receivedBytes / state.metadata.totalBytes) * 100));

    return ok({
      transferId: state.metadata.transferId,
      fileName: state.metadata.fileName,
      direction: 'receive',
      completedChunks: state.chunks.size,
      totalChunks: state.metadata.totalChunks,
      transferredBytes: state.receivedBytes,
      totalBytes: state.metadata.totalBytes,
      percent,
    });
  }

  async handleFileComplete(
    payload: Extract<AppPayload, { kind: 'file_complete' }>,
    options?: { asciiWidth?: number; asciiCompact?: boolean },
  ): Promise<Result<CompletedIncomingFile, DomainError>> {
    const state = this.incoming.get(payload.transferId);
    if (!state) {
      return err(
        domainError('FILE_TRANSFER_INVALID', `Transferencia desconhecida: ${payload.transferId}`),
      );
    }
    this.incoming.delete(payload.transferId);

    const ordered: Buffer[] = [];
    for (let i = 0; i < state.metadata.totalChunks; i++) {
      const part = state.chunks.get(i);
      if (!part) {
        return err(
          domainError(
            'FILE_INTEGRITY_MISMATCH',
            `Chunk ${i} ausente na transferencia de "${state.metadata.fileName}"`,
          ),
        );
      }
      ordered.push(part);
    }

    const fullBuffer = Buffer.concat(ordered);
    const actualSha256 = this.crypto.sha256Hex(fullBuffer);
    if (actualSha256 !== state.metadata.sha256 || actualSha256 !== payload.sha256) {
      return err(
        domainError(
          'FILE_INTEGRITY_MISMATCH',
          `Falha de integridade SHA-256 para "${state.metadata.fileName}" (esperado ${state.metadata.sha256.slice(0, 12)}, obtido ${actualSha256.slice(0, 12)})`,
        ),
      );
    }

    const savedRes = await this.fileStore.saveFile(state.metadata.fileName, fullBuffer);
    if (!savedRes.ok) return savedRes;

    let asciiPreview: AsciiRenderResult | undefined;
    if (state.metadata.isImage) {
      const renderRes = await this.asciiConverter.renderImageBuffer(fullBuffer, {
        width: options?.asciiWidth ?? 68,
        compact: options?.asciiCompact ?? false,
      });
      if (renderRes.ok) {
        asciiPreview = renderRes.value;
      }
    }

    return ok({
      metadata: state.metadata,
      savedPath: savedRes.value,
      sha256Verified: true,
      asciiPreview,
    });
  }
}
