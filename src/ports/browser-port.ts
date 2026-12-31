/**
 * REA Hexagonal Port for the CyberBrowser Remote Headless Chromium service.
 */

import type { DomainError, Result } from '../domain/result.js';
import type {
  BrowserBookmark,
  BrowserDownloadItem,
  BrowserEngineStatus,
  BrowserFrameSnapshot,
  BrowserInputEvent,
  BrowserProxyStatus,
  BrowserSessionSummary,
  BrowserStreamEvent,
} from '../domain/browser-types.js';
import type {
  ConfigureProxyRequest,
  CreateBookmarkRequest,
  CreateBrowserSessionRequest,
} from '../contracts/browser-contract.js';

export type BrowserEventListener = (event: BrowserStreamEvent) => void;

export interface RemoteBrowserPort {
  getStatus(): BrowserEngineStatus;
  listSessions(): readonly BrowserSessionSummary[];
  createSession(
    req?: Partial<CreateBrowserSessionRequest>,
  ): Promise<Result<BrowserSessionSummary, DomainError>>;
  closeSession(sessionId: string): Promise<Result<boolean, DomainError>>;
  navigate(sessionId: string, url: string): Promise<Result<BrowserSessionSummary, DomainError>>;
  goBack(sessionId: string): Promise<Result<BrowserSessionSummary, DomainError>>;
  goForward(sessionId: string): Promise<Result<BrowserSessionSummary, DomainError>>;
  reload(sessionId: string): Promise<Result<BrowserSessionSummary, DomainError>>;
  dispatchInput(
    sessionId: string,
    input: BrowserInputEvent,
  ): Promise<Result<BrowserFrameSnapshot | null, DomainError>>;
  toggleTrackerBlocker(
    sessionId: string,
    enabled?: boolean,
  ): Promise<Result<BrowserSessionSummary, DomainError>>;
  toggleAntiFingerprint(
    sessionId: string,
    enabled?: boolean,
  ): Promise<Result<BrowserSessionSummary, DomainError>>;
  toggleDomainException(
    sessionId: string,
    domain: string,
  ): Promise<Result<BrowserSessionSummary, DomainError>>;
  newIdentity(sessionId: string): Promise<Result<BrowserSessionSummary, DomainError>>;
  captureFrame(sessionId: string): Promise<Result<BrowserFrameSnapshot, DomainError>>;
  configureProxy(req: ConfigureProxyRequest): Promise<Result<BrowserProxyStatus, DomainError>>;
  refreshExitIp(): Promise<BrowserProxyStatus>;
  listBookmarks(): Promise<readonly BrowserBookmark[]>;
  addBookmark(req: CreateBookmarkRequest): Promise<Result<BrowserBookmark, DomainError>>;
  removeBookmark(id: string): Promise<Result<boolean, DomainError>>;
  listDownloads(): Promise<readonly BrowserDownloadItem[]>;
  getDownloadFile(fileName: string): Promise<Result<{ readonly fileName: string; readonly data: Buffer }, DomainError>>;
  subscribe(listener: BrowserEventListener): () => void;
  dispose(): Promise<void>;
}
