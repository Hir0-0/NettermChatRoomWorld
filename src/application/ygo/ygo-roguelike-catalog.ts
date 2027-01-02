/**
 * Catálogo puro da Camada Roguelike (Etapa 3) — ZERO I/O.
 * Contém:
 *  - 22 Relíquias / Skills Passivas Roguelike
 *  - 4 Decks Iniciais + modo Draft Aleatório (6 boosters iniciais)
 *  - 5 Booster Packs temáticos (estilo YGOIdle) com tabela de raridades
 *  - Definições de Chefes dos 3 Atos
 */

import type { YgoRarity, YgoRelic } from '../../domain/ygo-types.js';
import type { YgoAiTheme } from './ygo-ai-service.js';

export interface YgoStarterDeckDef {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly theme: YgoAiTheme | 'Draft';
  readonly isDraft: boolean;
  readonly draftPacks?: number;
  readonly startingDp: number;
  readonly startingRelicId?: string;
  readonly mainDeckIds: readonly number[];
  readonly extraDeckIds: readonly number[];
}

export interface YgoBoosterPackDef {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly priceDp: number;
  readonly cardsPerPack: number;
  readonly tier: 'standard' | 'ultra';
  readonly preferredRaces?: readonly string[];
  readonly preferredKeywords?: readonly string[];
  readonly accentColor: string;
}

export interface YgoActBossDef {
  readonly act: 1 | 2 | 3;
  readonly name: string;
  readonly title: string;
  readonly theme: YgoAiTheme;
  readonly skillName: string;
  readonly skillDescription: string;
  readonly relicIds: readonly string[];
  readonly lp: number;
}

/**
 * 22 Relíquias / Skills Passivas Roguelike (requisito mínimo: 20).
 */
export const YGO_RELICS_CATALOG: readonly YgoRelic[] = [
  {
    id: 'heart_of_the_cards',
    name: 'Coração das Cartas',
    description: '1x por duelo, escolha comprar diretamente 1 Monstro ou 1 Magia/Armadilha do seu Deck.',
    icon: '♥',
    rarity: 'Secret Rare',
    trigger: 'active_once_per_duel',
  },
  {
    id: 'reduced_tribute',
    name: 'Tributo Reduzido',
    description: 'Monstros Nível 5–6 não exigem tributo; Nível 7+ exigem apenas 1 tributo.',
    icon: '★',
    rarity: 'Ultra Rare',
    trigger: 'summon',
  },
  {
    id: 'dark_forge',
    name: 'Forja Sombria',
    description: 'Seus monstros virados para cima no campo ganham +300 ATK permanente.',
    icon: '⚒',
    rarity: 'Super Rare',
    trigger: 'passive_stats',
  },
  {
    id: 'battle_draw',
    name: 'Reciclagem de Batalha',
    description: 'Sempre que um monstro seu destruir um inimigo em batalha, compre 1 carta.',
    icon: '♻',
    rarity: 'Ultra Rare',
    trigger: 'battle_destroy',
  },
  {
    id: 'vitality_core',
    name: 'Núcleo de Vitalidade',
    description: 'Inicia cada duelo com +1000 LP bônus.',
    icon: '✚',
    rarity: 'Rare',
    trigger: 'duel_start',
  },
  {
    id: 'extra_opening_card',
    name: 'Mão do Estrategista',
    description: 'Comece cada duelo comprando +1 carta adicional na mão inicial (6 cartas).',
    icon: '🃏',
    rarity: 'Ultra Rare',
    trigger: 'duel_start',
  },
  {
    id: 'double_summon_relic',
    name: 'Sobrecarga de Invocação',
    description: 'Permite realizar até 2 Normal Summons por turno.',
    icon: '⚡',
    rarity: 'Secret Rare',
    trigger: 'summon',
  },
  {
    id: 'regeneration_core',
    name: 'Núcleo de Regeneração',
    description: 'Recupera +300 LP automaticamente no início de cada turno seu.',
    icon: '🌿',
    rarity: 'Super Rare',
    trigger: 'draw_phase',
  },
  {
    id: 'cyber_overclock',
    name: 'Overclock Cyberdeck',
    description: 'Todos os seus monstros em campo recebem +200 ATK passivo.',
    icon: '⚙',
    rarity: 'Common',
    trigger: 'passive_stats',
  },
  {
    id: 'opening_burn',
    name: 'Pulso de Ignição',
    description: 'No início de cada duelo, causa 500 de dano direto ao oponente.',
    icon: '🔥',
    rarity: 'Rare',
    trigger: 'duel_start',
  },
  {
    id: 'dragon_bloodline',
    name: 'Linhagem Dracônica',
    description: 'Monstros do tipo Dragon sob seu controle ganham +400 ATK.',
    icon: '🐉',
    rarity: 'Super Rare',
    trigger: 'passive_stats',
  },
  {
    id: 'arcane_conduit',
    name: 'Conduto Arcano',
    description: 'Monstros do tipo Spellcaster sob seu controle ganham +400 ATK.',
    icon: '✦',
    rarity: 'Super Rare',
    trigger: 'passive_stats',
  },
  {
    id: 'machine_protocol',
    name: 'Protocolo Machine',
    description: 'Monstros Machine e Cyberse sob seu controle ganham +400 ATK.',
    icon: '🤖',
    rarity: 'Super Rare',
    trigger: 'passive_stats',
  },
  {
    id: 'shadow_pact',
    name: 'Pacto das Sombras',
    description: 'Monstros do atributo DARK sob seu controle ganham +400 ATK.',
    icon: '☾',
    rarity: 'Super Rare',
    trigger: 'passive_stats',
  },
  {
    id: 'light_radiance',
    name: 'Aura Solar',
    description: 'Monstros do atributo LIGHT sob seu controle ganham +400 ATK.',
    icon: '☀',
    rarity: 'Super Rare',
    trigger: 'passive_stats',
  },
  {
    id: 'extra_deck_surge',
    name: 'Ressonância Extra Deck',
    description: 'Monstros Fusion, Synchro, Xyz e Link aliados ganham +500 ATK.',
    icon: '◈',
    rarity: 'Ultra Rare',
    trigger: 'passive_stats',
  },
  {
    id: 'star_chip_magnet',
    name: 'Ímã de Star Chips',
    description: 'Aumenta em +35% os DP / Star Chips ganhos após cada duelo.',
    icon: '💰',
    rarity: 'Rare',
    trigger: 'duel_start',
  },
  {
    id: 'merchant_vip',
    name: 'Passe VIP da Loja',
    description: 'Concede 20% de desconto em pacotes, cartas avulsas e remoção na Loja.',
    icon: '🏷',
    rarity: 'Rare',
    trigger: 'duel_start',
  },
  {
    id: 'lucky_foil',
    name: 'Brilho Secreto',
    description: 'Aumenta significativamente as chances de Ultra Rare e Secret Rare nos Boosters.',
    icon: '✨',
    rarity: 'Ultra Rare',
    trigger: 'duel_start',
  },
  {
    id: 'shrine_blessing',
    name: 'Bênção do Santuário',
    description: 'Santuários curam +50% a mais de LP persistente da run.',
    icon: '⛩',
    rarity: 'Common',
    trigger: 'duel_start',
  },
  {
    id: 'duelist_shield',
    name: 'Barreira Holográfica',
    description: 'Recupera +500 LP persistente automaticamente ao vencer qualquer duelo.',
    icon: '🛡',
    rarity: 'Super Rare',
    trigger: 'duel_start',
  },
  {
    id: 'tactical_scavenge',
    name: 'Coleta Tática',
    description: 'Mostra +1 carta extra nas escolhas de recompensa pós-duelo (1 de 4).',
    icon: '🔎',
    rarity: 'Rare',
    trigger: 'duel_start',
  },
];

export const YGO_RELIC_BY_ID: ReadonlyMap<string, YgoRelic> = new Map(
  YGO_RELICS_CATALOG.map((r) => [r.id, r]),
);

/**
 * 4 Decks Iniciais curados + 1 modo Draft Aleatório (6 boosters iniciais).
 */
export const YGO_STARTER_DECKS: readonly YgoStarterDeckDef[] = [
  {
    id: 'dragons_wrath',
    name: "Dragon's Wrath",
    subtitle: 'Poder bruto com Blue-Eyes, Red-Eyes e dragões de alto ATK.',
    theme: 'Dragon',
    isDraft: false,
    startingDp: 180,
    startingRelicId: 'dragon_bloodline',
    mainDeckIds: [
      89631139, 89631139, // 2x Blue-Eyes White Dragon
      74677422, // Red-Eyes Black Dragon
      43096270, 43096270, // 2x Alexandrite Dragon
      11091375, 11091375, // 2x Luster Dragon
      79814787, 79814787, // 2x The White Stone of Legend
      63977008, // Junk Synchron
      14898066, // Vorse Raider
      26202165, // Sangan
      55144522, // Pot of Greed
      83764718, // Monster Reborn
      24094653, // Polymerization
      12580477, // Raigeki
      5318639,  // Mystical Space Typhoon
      44095762, // Mirror Force
      4206964,  // Trap Hole
      97077563, // Call of the Haunted
    ],
    extraDeckIds: [23995346, 44508094, 84013237],
  },
  {
    id: 'arcane_spellcasters',
    name: 'Arcane Spellcasters',
    subtitle: 'Controle tático com Dark Magician, compra acelerada e Counter Traps.',
    theme: 'Spellcaster',
    isDraft: false,
    startingDp: 200,
    startingRelicId: 'arcane_conduit',
    mainDeckIds: [
      46986414, 46986414, // 2x Dark Magician
      38033121, 38033121, // 2x Dark Magician Girl
      71413901, 71413901, // 2x Breaker the Magical Warrior
      69140098, 69140098, // 2x Gemini Elf
      31560081, 31560081, // 2x Magician of Faith
      26202165, // Sangan
      40640057, // Kuriboh
      55144522, // Pot of Greed
      79571449, // Graceful Charity
      83764718, // Monster Reborn
      14087893, // Book of Moon
      72302403, // Swords of Revealing Light
      53129443, // Dark Hole
      41420027, // Solemn Judgment
      62279055, // Magic Cylinder
    ],
    extraDeckIds: [84013237, 1861629],
  },
  {
    id: 'cyber_machina',
    name: 'Cyber Machina',
    subtitle: 'Pressão agressiva com Cyber Dragon, Jinzo, Fusão e Synchro/Link.',
    theme: 'Cyber',
    isDraft: false,
    startingDp: 190,
    startingRelicId: 'machine_protocol',
    mainDeckIds: [
      70095154, 70095154, // 2x Cyber Dragon
      77585513, // Jinzo
      63977008, 63977008, // 2x Junk Synchron
      20721928, 20721928, // 2x Elemental HERO Sparkman
      43096270, // Alexandrite Dragon
      91152256, 91152256, // 2x Celtic Guardian
      26202165, // Sangan
      40640057, // Kuriboh
      24094653, // Polymerization
      55144522, // Pot of Greed
      5318639,  // Mystical Space Typhoon
      19613556, // Heavy Storm
      73915051, // Scapegoat
      40619825, // Axe of Despair
      29401950, // Bottomless Trap Hole
      56120475, // Sakuretsu Armor
    ],
    extraDeckIds: [1546123, 44508094, 84013237, 1861629],
  },
  {
    id: 'shadow_fiends',
    name: 'Shadow Fiends',
    subtitle: 'Demônios clássicos, destruição em cadeia e controle do Cemitério.',
    theme: 'Fiend',
    isDraft: false,
    startingDp: 190,
    startingRelicId: 'shadow_pact',
    mainDeckIds: [
      70781052, 70781052, // 2x Summoned Skull
      14898066, 14898066, // 2x Vorse Raider
      97590747, 97590747, // 2x La Jinn
      26202165, 26202165, // 2x Sangan
      54652250, 54652250, // 2x Man-Eater Bug
      40640057, 40640057, // 2x Kuriboh
      53129443, // Dark Hole
      83764718, // Monster Reborn
      40619825, // Axe of Despair
      55144522, // Pot of Greed
      53582587, // Torrential Tribute
      97077563, // Call of the Haunted
      94192409, // Compulsory Evacuation Device
      44095762, // Mirror Force
    ],
    extraDeckIds: [84013237, 1861629],
  },
  {
    id: 'random_draft',
    name: 'Draft Aleatório (6 Boosters)',
    subtitle: 'Comece sem deck pronto e abra 6 Booster Packs iniciais para forjar sua estratégia!',
    theme: 'Draft',
    isDraft: true,
    draftPacks: 6,
    startingDp: 220,
    startingRelicId: 'lucky_foil',
    mainDeckIds: [],
    extraDeckIds: [],
  },
];

/**
 * Booster Packs temáticos estilo YGOIdle.
 */
export const YGO_BOOSTER_PACKS: readonly YgoBoosterPackDef[] = [
  {
    id: 'legend_of_cyberdeck',
    name: 'Legend of Cyberdeck',
    description: 'Pacote clássico balanceado com monstros icônicos, magias staples e armadilhas.',
    priceDp: 100,
    cardsPerPack: 5,
    tier: 'standard',
    accentColor: '#38bdf8',
  },
  {
    id: 'dragon_ascension',
    name: 'Dragon Ascension',
    description: 'Foco em Dragões lendários, Blue-Eyes, Red-Eyes e suporte de fusão/tributo.',
    priceDp: 130,
    cardsPerPack: 5,
    tier: 'standard',
    preferredRaces: ['Dragon'],
    preferredKeywords: ['dragon', 'blue-eyes', 'red-eyes', 'polymerization'],
    accentColor: '#f59e0b',
  },
  {
    id: 'arcane_codex',
    name: 'Arcane Codex',
    description: 'Spellcasters, Magias de compra/controle e Counter Traps de alto valor.',
    priceDp: 130,
    cardsPerPack: 5,
    tier: 'standard',
    preferredRaces: ['Spellcaster'],
    preferredKeywords: ['magician', 'spell', 'book', 'solemn', 'pot'],
    accentColor: '#a855f7',
  },
  {
    id: 'chrome_overdrive',
    name: 'Chrome Overdrive',
    description: 'Machines, HEROs, Tuners e chefões de Extra Deck (Fusion/Synchro/Xyz/Link).',
    priceDp: 140,
    cardsPerPack: 5,
    tier: 'standard',
    preferredRaces: ['Machine', 'Warrior', 'Cyberse'],
    preferredKeywords: ['cyber', 'hero', 'synchron', 'jinzo', 'utopia', 'decode', 'stardust'],
    accentColor: '#22d3ee',
  },
  {
    id: 'ultra_vault',
    name: 'Ultra Vault // VIP',
    description: 'Pacote premium com 1 Ultra Rare ou Secret Rare garantida no último slot!',
    priceDp: 240,
    cardsPerPack: 5,
    tier: 'ultra',
    accentColor: '#f43f5e',
  },
];

export const YGO_ACT_BOSSES: readonly YgoActBossDef[] = [
  {
    act: 1,
    name: 'Kaiba-99 // DRACO',
    title: 'Guardião do Ato I — Império Dracônico',
    theme: 'Dragon',
    skillName: 'Dragon Overdrive',
    skillDescription: 'Dragões do chefe recebem +400 ATK e tributos reduzidos.',
    relicIds: ['dragon_bloodline', 'reduced_tribute'],
    lp: 8000,
  },
  {
    act: 2,
    name: 'Arcana // MAGUS',
    title: 'Guardião do Ato II — Círculo Proibido',
    theme: 'Spellcaster',
    skillName: 'Arcane Seal',
    skillDescription: 'Começa com +1 carta na mão e Spellcasters com +400 ATK.',
    relicIds: ['arcane_conduit', 'extra_opening_card'],
    lp: 8500,
  },
  {
    act: 3,
    name: 'APEX // CYBER-PHARAOH',
    title: 'Chefe Final do Ato III — Soberano do Cyberdeck',
    theme: 'Cyber',
    skillName: 'Millennium Overclock',
    skillDescription: 'Extra Deck +500 ATK, +1000 LP inicial e +300 ATK global.',
    relicIds: ['extra_deck_surge', 'dark_forge', 'vitality_core'],
    lp: 9000,
  },
];

export const YGO_RARITY_ORDER: readonly YgoRarity[] = [
  'Common',
  'Rare',
  'Super Rare',
  'Ultra Rare',
  'Secret Rare',
];
