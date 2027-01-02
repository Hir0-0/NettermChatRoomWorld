/**
 * Porta REA do Banco de Dados Oficial (YGOProDeck), Cache Local e Assets Customizados (`data/ygo-assets/`).
 */

import type { YgoCardSearchQuery } from '../contracts/ygo-contract.js';
import type { DomainError, Result } from '../domain/result.js';
import type {
  YgoAssetCategory,
  YgoCard,
  YgoLocalAssetsCatalog,
  YgoRarity,
  YgoRelic,
  YgoRunState,
} from '../domain/ygo-types.js';
import type {
  YgoDuelAction,
  YgoDuelSnapshot,
  YgoExtraSummonOption,
} from '../application/ygo/ygo-duel-engine.js';
import type { YgoAiDifficulty, YgoAiTheme } from '../application/ygo/ygo-ai-service.js';
import type {
  YgoActBossDef,
  YgoBoosterPackDef,
  YgoStarterDeckDef,
} from '../application/ygo/ygo-roguelike-catalog.js';

export interface YgoCardSearchResult {
  readonly cards: readonly YgoCard[];
  readonly total: number;
  readonly source: 'cache' | 'remote' | 'curated-fallback';
  readonly cachedTotal: number;
}

export interface YgoCardImageOutput {
  readonly buffer: Buffer;
  readonly contentType: string;
  readonly fromCache: boolean;
}

export interface YgoDatabaseStats {
  readonly cachedCards: number;
  readonly curatedCards: number;
  readonly totalIndexedCards: number;
  readonly cachedImages: number;
  readonly assetsCount: number;
  readonly cacheDir: string;
  readonly assetsDir: string;
}

export interface YgoDatabasePort {
  searchCards(query: YgoCardSearchQuery): Promise<Result<YgoCardSearchResult, DomainError>>;
  getCardById(
    cardId: number,
    options?: { allowRemote?: boolean },
  ): Promise<Result<YgoCard, DomainError>>;
  getCardImage(cardId: number): Promise<Result<YgoCardImageOutput, DomainError>>;
  listLocalAssets(): Promise<YgoLocalAssetsCatalog>;
  readLocalAsset(
    category: YgoAssetCategory,
    fileName: string,
  ): Promise<Result<{ readonly buffer: Buffer; readonly contentType: string }, DomainError>>;
  getDatabaseStats(): Promise<YgoDatabaseStats>;
}

/* ================= ETAPA 3: PORTAS ROGUELIKE & PERSISTÊNCIA ================= */

export interface YgoPulledBoosterCard {
  readonly card: YgoCard;
  readonly pulledRarity: YgoRarity;
  readonly isNewToCollection: boolean;
}

export interface YgoBoosterOpenResult {
  readonly pack: YgoBoosterPackDef;
  readonly cards: readonly YgoPulledBoosterCard[];
  readonly remainingDp: number;
  readonly draftPacksRemaining: number;
}

export interface YgoShopOfferCard {
  readonly offerId: string;
  readonly cardId: number;
  readonly priceDp: number;
  readonly sold: boolean;
}

export interface YgoShopState {
  readonly nodeId: string;
  readonly packs: readonly { readonly packId: string; readonly priceDp: number }[];
  readonly singleCards: readonly YgoShopOfferCard[];
  readonly removeCardPriceDp: number;
  readonly removedCount: number;
}

export interface YgoPendingReward {
  readonly nodeId: string;
  readonly nodeType: 'DUEL' | 'ELITE' | 'BOSS';
  readonly dpAwarded: number;
  readonly cardChoices: readonly number[];
  readonly relicChoices: readonly YgoRelic[];
  readonly freeBoosterPackId?: string;
  readonly cardClaimed: boolean;
  readonly relicClaimed: boolean;
  readonly boosterClaimed: boolean;
}

export interface YgoExtendedRunState extends YgoRunState {
  readonly draftPacksRemaining: number;
  readonly foiledCardIds: readonly number[];
  readonly activeShop: YgoShopState | null;
  readonly activeShrineNodeId: string | null;
  readonly pendingReward: YgoPendingReward | null;
  readonly activeDuelNodeId: string | null;
}

export interface YgoRunHistoryEntry {
  readonly runId: string;
  readonly starterId: string;
  readonly actReached: 1 | 2 | 3;
  readonly wins: number;
  readonly status: 'victory' | 'defeat' | 'abandoned';
  readonly deckSize: number;
  readonly relicsCount: number;
  readonly finishedAt: string;
}

export interface YgoProfileStats {
  readonly runsStarted: number;
  readonly runsWon: number;
  readonly duelsWon: number;
  readonly duelsLost: number;
  readonly boostersOpened: number;
  readonly totalDpEarned: number;
}

export interface YgoSaveProfile {
  readonly version: 1;
  readonly activeRun: YgoExtendedRunState | null;
  readonly collectionCardIds: readonly number[];
  readonly stats: YgoProfileStats;
  readonly history: readonly YgoRunHistoryEntry[];
  readonly updatedAt: string;
}

export interface YgoSaveStorePort {
  loadProfile(): Promise<YgoSaveProfile>;
  saveProfile(profile: YgoSaveProfile): Promise<void>;
  saveRunSnapshot(run: YgoExtendedRunState): Promise<void>;
  getSavesDir(): string;
}

export interface YgoDuelView {
  readonly mode: 'run' | 'free';
  readonly nodeId: string | null;
  readonly opponentTitle: string;
  readonly opponentQuote: string;
  readonly opponentDifficulty: YgoAiDifficulty;
  readonly opponentTheme: YgoAiTheme;
  readonly bossSkill?: string;
  readonly state: YgoDuelSnapshot;
  readonly availableExtraSummons: readonly YgoExtraSummonOption[];
  readonly eligibleChainResponseIds: readonly string[];
  readonly cards: Readonly<Record<string, YgoCard>>;
}

export interface YgoRoguelikeCatalog {
  readonly starters: readonly YgoStarterDeckDef[];
  readonly boosters: readonly YgoBoosterPackDef[];
  readonly relics: readonly YgoRelic[];
  readonly bosses: readonly YgoActBossDef[];
  readonly aiThemes: readonly YgoAiTheme[];
}

export interface YgoRoguelikeServicePort {
  getCatalog(): YgoRoguelikeCatalog;
  getProfile(): Promise<YgoSaveProfile>;
  getActiveRun(): Promise<YgoExtendedRunState | null>;
  startRun(input: {
    readonly starterId: string;
    readonly deckMinSize?: 20 | 40;
    readonly seed?: string;
  }): Promise<Result<YgoExtendedRunState, DomainError>>;
  abandonRun(): Promise<Result<YgoSaveProfile, DomainError>>;
  selectMapNode(nodeId: string): Promise<
    Result<
      {
        readonly run: YgoExtendedRunState;
        readonly duel?: YgoDuelView;
      },
      DomainError
    >
  >;
  openBooster(input: {
    readonly packId: string;
    readonly source?: 'auto' | 'draft' | 'reward' | 'shop' | 'collection';
    readonly autoAddToDeck?: boolean;
  }): Promise<Result<{ readonly result: YgoBoosterOpenResult; readonly run: YgoExtendedRunState | null }, DomainError>>;
  shopAction(input:
    | { readonly action: 'buy_card'; readonly offerId: string }
    | { readonly action: 'buy_pack'; readonly packId: string; readonly autoAddToDeck?: boolean }
    | { readonly action: 'remove_card'; readonly cardId: number }
    | { readonly action: 'leave' },
  ): Promise<
    Result<
      {
        readonly run: YgoExtendedRunState;
        readonly boosterResult?: YgoBoosterOpenResult;
      },
      DomainError
    >
  >;
  shrineAction(input:
    | { readonly action: 'heal' }
    | { readonly action: 'foil'; readonly cardId: number }
    | { readonly action: 'duplicate'; readonly cardId: number },
  ): Promise<Result<YgoExtendedRunState, DomainError>>;
  claimReward(input: {
    readonly cardId?: number;
    readonly relicId?: string;
    readonly openBooster?: boolean;
    readonly skip?: boolean;
  }): Promise<
    Result<
      {
        readonly run: YgoExtendedRunState;
        readonly boosterResult?: YgoBoosterOpenResult;
      },
      DomainError
    >
  >;
  updateRunDeck(input: {
    readonly deckCardIds: readonly number[];
    readonly extraDeckCardIds: readonly number[];
    readonly deckMinSize?: 20 | 40;
  }): Promise<Result<YgoExtendedRunState, DomainError>>;
  startFreeDuel(input: {
    readonly playerDeckIds: readonly number[];
    readonly playerExtraDeckIds?: readonly number[];
    readonly opponentTheme: YgoAiTheme;
    readonly difficulty?: YgoAiDifficulty;
    readonly playerName?: string;
    readonly relicIds?: readonly string[];
  }): Promise<Result<YgoDuelView, DomainError>>;
  getActiveDuel(): Promise<YgoDuelView | null>;
  dispatchDuelAction(action: YgoDuelAction): Promise<
    Result<
      {
        readonly duel: YgoDuelView;
        readonly run: YgoExtendedRunState | null;
      },
      DomainError
    >
  >;
}
