/**
 * Catálogo da Etapa 3 — Relíquias Passivas (12), Avatares Desbloqueáveis com Passivas (5)
 * e Loja de Boosters com Duel Points (3 pacotes).
 */

export const RELICS_CATALOG = [
  {
    id: 'draw_turn_1',
    name: 'Mão Acelerada',
    icon: '🃏',
    rarity: 'Rare',
    desc: 'Comece cada onda comprando +1 carta adicional no Turno 1.',
  },
  {
    id: 'wave_shield',
    name: 'Escudo Holográfico',
    icon: '🛡',
    rarity: 'Rare',
    desc: 'Ganha um escudo de 500 LP no início de cada onda (protege seu LP persistente).',
  },
  {
    id: 'power_core',
    name: 'Núcleo de Sobrecarga',
    icon: '⚡',
    rarity: 'Common',
    desc: 'Todos os seus monstros em campo ganham +200 ATK permanente.',
  },
  {
    id: 'coin_magnet',
    name: 'Coletor de Fichas',
    icon: '🪙',
    rarity: 'Common',
    desc: 'Ganha +30% mais Moedas da Run ao vencer cada onda.',
  },
  {
    id: 'tribute_discount',
    name: 'Selo de Tributo Leve',
    icon: '★',
    rarity: 'Ultra Rare',
    desc: 'Monstros Nível 5–6 não exigem tributo; Nível 7+ exigem apenas 1 tributo.',
  },
  {
    id: 'battle_scavenge',
    name: 'Reciclagem Tática',
    icon: '♻',
    rarity: 'Rare',
    desc: 'Compre 1 carta sempre que destruir um monstro inimigo em batalha.',
  },
  {
    id: 'vampiric_drain',
    name: 'Dreno Holográfico',
    icon: '🩸',
    rarity: 'Rare',
    desc: 'Recupere +200 LP ao destruir um monstro inimigo em batalha.',
  },
  {
    id: 'first_strike_burn',
    name: 'Pulso de Abertura',
    icon: '🔥',
    rarity: 'Rare',
    desc: 'Causa 400 de dano direto ao oponente no início de cada onda.',
  },
  {
    id: 'trap_mastery',
    name: 'Bastião de Armadilhas',
    icon: '⚙',
    rarity: 'Common',
    desc: 'Sempre que uma Armadilha sua disparar, causa +300 de dano extra ao oponente.',
  },
  {
    id: 'light_dark_prism',
    name: 'Prisma Luz & Trevas',
    icon: '◈',
    rarity: 'Ultra Rare',
    desc: 'Seus monstros de atributo LIGHT ou DARK ganham +300 ATK adicional.',
  },
  {
    id: 'recovery_pulse',
    name: 'Pulso de Recuperação',
    icon: '✚',
    rarity: 'Rare',
    desc: 'Restaura +350 LP persistente automaticamente ao vencer cada onda.',
  },
  {
    id: 'reroll_coupon',
    name: 'Passe de Re-roll',
    icon: '🎲',
    rarity: 'Common',
    desc: 'O primeiro Re-roll de cada tela de recompensa pós-duelo é GRATUITO.',
  },
];

export const RELIC_BY_ID = new Map(RELICS_CATALOG.map((r) => [r.id, r]));

/**
 * Avatares desbloqueáveis com Duel Points (DP) e passivas exclusivas de início de Run.
 */
export const DUELIST_AVATARS = [
  {
    id: 'hiro_novice',
    name: 'Hiro // Duelista',
    title: 'Iniciante de Domino',
    costDp: 0,
    color: '#38bdf8',
    passiveTitle: 'Reserva Tática',
    passiveDesc: 'Inicia a Run com +100 Moedas extras (200 moedas) para Re-rolls rápidos.',
    bonusCoins: 100,
    bonusMaxLp: 0,
    startingRelicIds: [],
    bonusStarterCardIds: [],
  },
  {
    id: 'draco_ace',
    name: 'Seto // Draco Ace',
    title: 'Domador de Dragões',
    costDp: 150,
    color: '#f59e0b',
    passiveTitle: 'Sangue Dracônico',
    passiveDesc: 'Começa a Run com Selo de Tributo Leve e 1 Blue-Eyes White Dragon no deck inicial.',
    bonusCoins: 0,
    bonusMaxLp: 0,
    startingRelicIds: ['tribute_discount'],
    bonusStarterCardIds: [89631139],
  },
  {
    id: 'arcana_sage',
    name: 'Arcana // Místico',
    title: 'Mestre da Velocidade',
    costDp: 200,
    color: '#60a5fa',
    passiveTitle: 'Fluxo Arcano',
    passiveDesc: 'Começa a Run com Mão Acelerada (+1 carta no Turno 1) e 1 Dark Magician Girl no deck.',
    bonusCoins: 0,
    bonusMaxLp: 0,
    startingRelicIds: ['draw_turn_1'],
    bonusStarterCardIds: [38033121],
  },
  {
    id: 'shadow_warden',
    name: 'Noctis // Espectro',
    title: 'Duelista das Sombras',
    costDp: 250,
    color: '#ef4444',
    passiveTitle: 'Pressão Sombria',
    passiveDesc: 'Começa com Pulso de Abertura (400 dano inicial por onda) e Dreno Holográfico (+200 LP por abate).',
    bonusCoins: 0,
    bonusMaxLp: 0,
    startingRelicIds: ['first_strike_burn', 'vampiric_drain'],
    bonusStarterCardIds: [],
  },
  {
    id: 'cyber_architect',
    name: 'Apex // Cyber',
    title: 'Engenheiro Holográfico',
    costDp: 350,
    color: '#10b981',
    passiveTitle: 'Armadura Quântica',
    passiveDesc: 'Começa com 4500 LP Máximo, Escudo Holográfico (+500/onda) e Reciclagem Tática.',
    bonusCoins: 0,
    bonusMaxLp: 500,
    startingRelicIds: ['wave_shield', 'battle_scavenge'],
    bonusStarterCardIds: [],
  },
];

export const AVATAR_BY_ID = new Map(DUELIST_AVATARS.map((a) => [a.id, a]));

/**
 * Loja de Boosters (Meta-Progressão com Duel Points ganhos ao final das Runs).
 */
export const DP_BOOSTER_PACKS = [
  {
    id: 'domino_classic',
    name: 'Booster Clássico de Domino',
    desc: '3 cartas do pool YGOPRODeck para desbloquear como opções de deck inicial.',
    costDp: 80,
    cardsPerPack: 3,
    guaranteedUltra: false,
    accent: '#38bdf8',
    preferredRaces: ['Dragon', 'Warrior', 'Beast-Warrior'],
  },
  {
    id: 'arcane_tactics',
    name: 'Booster Tático & Arcano',
    desc: '3 cartas com alta chance de Magias, Armadilhas e Spellcasters.',
    costDp: 120,
    cardsPerPack: 3,
    guaranteedUltra: false,
    accent: '#f59e0b',
    preferredRaces: ['Spellcaster', 'Fiend', 'Normal'],
  },
  {
    id: 'ultra_holo_vault',
    name: 'Cofre Ultra Holográfico',
    desc: '3 cartas com 1 Ultra Rare garantida no último slot para turbinar sua coleção!',
    costDp: 200,
    cardsPerPack: 3,
    guaranteedUltra: true,
    accent: '#10b981',
    preferredRaces: ['Dragon', 'Machine', 'Spellcaster'],
  },
];
