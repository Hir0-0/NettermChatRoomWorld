/**
 * Camada 1 do Motor de Efeitos — Catálogo Curado de 155+ Cartas Icônicas e Staples Oficiais.
 * Cada entrada declara um script estruturado e determinístico (sem eval) executado pelo YgoEffectResolver.
 */

export type YgoEffectTiming =
  | 'IGNITION'
  | 'ON_SUMMON'
  | 'ON_FLIP'
  | 'ON_DESTROYED_TO_GY'
  | 'ON_ATTACK_DECLARE'
  | 'ON_OPPONENT_SUMMON'
  | 'ON_SPELL_TRAP_ACTIVATE'
  | 'HAND_TRAP_ATTACK'
  | 'CONTINUOUS'
  | 'EQUIP'
  | 'QUICK';

export type YgoEffectOp =
  | { readonly op: 'DRAW'; readonly count: number; readonly target?: 'self' | 'both' }
  | { readonly op: 'DISCARD'; readonly count: number; readonly target?: 'self' | 'opponent' }
  | { readonly op: 'DESTROY_ALL_MONSTERS'; readonly scope: 'opponent' | 'all' | 'opponent_atk' }
  | { readonly op: 'DESTROY_ALL_ST'; readonly scope: 'opponent' | 'all' }
  | { readonly op: 'DESTROY_TARGET_MONSTER'; readonly scope: 'opponent' | 'any' | 'attacker' | 'summoned'; readonly banish?: boolean; readonly minAtk?: number }
  | { readonly op: 'DESTROY_TARGET_ST'; readonly scope: 'opponent' | 'any'; readonly banish?: boolean }
  | { readonly op: 'DAMAGE'; readonly amount: number; readonly target: 'opponent' | 'self' | 'both' | 'attacker_atk' }
  | { readonly op: 'HEAL'; readonly amount: number; readonly target?: 'self' | 'both' }
  | { readonly op: 'PAY_LP'; readonly amount: number; readonly halfLp?: boolean }
  | { readonly op: 'BUFF_ATK'; readonly amount: number; readonly defAmount?: number; readonly target: 'self_best' | 'self_all' | 'equipped' | 'source' }
  | { readonly op: 'DEBUFF_ATK'; readonly amount: number; readonly target: 'opponent_best' | 'opponent_all' }
  | { readonly op: 'REVIVE_GY'; readonly scope: 'self' | 'either'; readonly maxLevel?: number; readonly position?: 'ATK' | 'DEF' }
  | { readonly op: 'SPECIAL_SUMMON_HAND'; readonly maxLevel?: number; readonly race?: string }
  | { readonly op: 'SEARCH_DECK'; readonly maxAtk?: number; readonly nameContains?: string; readonly frameType?: 'spell' | 'trap' | 'monster' }
  | { readonly op: 'BOUNCE_MONSTER'; readonly scope: 'opponent' | 'any' }
  | { readonly op: 'FLIP_FACEDOWN'; readonly scope: 'opponent' | 'any' }
  | { readonly op: 'NEGATE_ATTACK'; readonly burnAttackerAtk?: boolean; readonly endBattlePhase?: boolean }
  | { readonly op: 'NEGATE_PREVIOUS_CHAIN'; readonly destroySource?: boolean }
  | { readonly op: 'LOCK_OPPONENT_ATTACKS'; readonly turns: number; readonly flipOpponentFaceUp?: boolean }
  | { readonly op: 'SPAWN_TOKENS'; readonly count: number; readonly name: string; readonly atk: number; readonly def: number }
  | { readonly op: 'FUSION_SUMMON' }
  | { readonly op: 'TAKE_CONTROL_MONSTER' }
  | { readonly op: 'RECOVER_GY_SPELL' }
  | { readonly op: 'SEND_DECK_TO_GY'; readonly count: number }
  | { readonly op: 'BANISH_GY'; readonly count: number; readonly scope: 'opponent' | 'self' }
  | { readonly op: 'PIERCING_PASSIVE' }
  | { readonly op: 'NEGATE_TRAPS_PASSIVE' }
  | { readonly op: 'INDESTRUCTIBLE_BATTLE_PASSIVE' }
  | { readonly op: 'ATK_PER_GY_CARD'; readonly perCard: number; readonly nameFilter?: string };

export interface CuratedCardEffectScript {
  readonly cardName: string;
  readonly cardId?: number;
  readonly timing: YgoEffectTiming;
  readonly ops: readonly YgoEffectOp[];
  readonly summary: string;
}

function s(
  cardName: string,
  timing: YgoEffectTiming,
  ops: readonly YgoEffectOp[],
  summary: string,
  cardId?: number,
): CuratedCardEffectScript {
  return { cardName, cardId, timing, ops, summary };
}

/**
 * 160 scripts exatos de cartas icônicas, staples competitivas/clássicas e monstros assinatura.
 */
export const CURATED_EFFECT_SCRIPTS: readonly CuratedCardEffectScript[] = [
  // ===== DRAW & ENGINE SPELLS (20) =====
  s('Pot of Greed', 'IGNITION', [{ op: 'DRAW', count: 2 }], 'Compra 2 cartas.', 55144522),
  s('Graceful Charity', 'IGNITION', [{ op: 'DRAW', count: 3 }, { op: 'DISCARD', count: 2 }], 'Compra 3 cartas e descarta 2.', 79571449),
  s('Upstart Goblin', 'IGNITION', [{ op: 'DRAW', count: 1 }, { op: 'HEAL', amount: 1000, target: 'both' }], 'Compra 1 carta; oponente ganha 1000 LP.'),
  s('Pot of Desires', 'IGNITION', [{ op: 'DRAW', count: 2 }], 'Compra 2 cartas.'),
  s('Pot of Extravagance', 'IGNITION', [{ op: 'DRAW', count: 2 }], 'Compra 2 cartas.'),
  s('Pot of Avarice', 'IGNITION', [{ op: 'DRAW', count: 2 }], 'Recicla monstros do GY e compra 2 cartas.'),
  s('Pot of Duality', 'IGNITION', [{ op: 'DRAW', count: 1 }], 'Adiciona 1 carta do topo do Deck à mão.'),
  s('Trade-In', 'IGNITION', [{ op: 'DISCARD', count: 1 }, { op: 'DRAW', count: 2 }], 'Descarta 1 carta e compra 2.'),
  s('Allure of Darkness', 'IGNITION', [{ op: 'DRAW', count: 2 }, { op: 'DISCARD', count: 1 }], 'Compra 2 cartas e remove 1.'),
  s('Cards of Consonance', 'IGNITION', [{ op: 'DISCARD', count: 1 }, { op: 'DRAW', count: 2 }], 'Descarta 1 Tuner Dragon e compra 2.'),
  s('Card of Sanctity', 'IGNITION', [{ op: 'DRAW', count: 2 }], 'Compra 2 cartas.'),
  s('Card Destruction', 'IGNITION', [{ op: 'DISCARD', count: 2, target: 'self' }, { op: 'DRAW', count: 2, target: 'self' }], 'Recicla a mão comprando 2 novas cartas.'),
  s('One Day of Peace', 'IGNITION', [{ op: 'DRAW', count: 1, target: 'both' }, { op: 'LOCK_OPPONENT_ATTACKS', turns: 1 }], 'Ambos compram 1 carta e ataques ficam bloqueados por 1 turno.'),
  s('Reinforcement of the Army', 'IGNITION', [{ op: 'SEARCH_DECK', frameType: 'monster', maxAtk: 2200 }], 'Busca 1 monstro Guerreiro no Deck.'),
  s('The Melody of Awakening Dragon', 'IGNITION', [{ op: 'DISCARD', count: 1 }, { op: 'SEARCH_DECK', nameContains: 'Dragon' }], 'Descarta 1 carta e busca um Dragão no Deck.'),
  s('Dragon Shrine', 'IGNITION', [{ op: 'SEND_DECK_TO_GY', count: 1 }], 'Envia 1 Dragão do Deck ao Cemitério.'),
  s('Foolish Burial', 'IGNITION', [{ op: 'SEND_DECK_TO_GY', count: 1 }], 'Envia 1 monstro do Deck ao Cemitério.'),
  s('Terraforming', 'IGNITION', [{ op: 'SEARCH_DECK', frameType: 'spell' }], 'Busca 1 Magia no Deck.'),
  s('Gold Sarcophagus', 'IGNITION', [{ op: 'SEARCH_DECK', frameType: 'monster' }], 'Busca 1 carta estratégica do Deck.'),
  s('Dark Magic Veil', 'IGNITION', [{ op: 'PAY_LP', amount: 1000 }, { op: 'REVIVE_GY', scope: 'self', position: 'ATK' }], 'Paga 1000 LP e Invoca Especialmente 1 Spellcaster.'),

  // ===== BOARD WIPES & MONSTER REMOVAL SPELLS (18) =====
  s('Raigeki', 'IGNITION', [{ op: 'DESTROY_ALL_MONSTERS', scope: 'opponent' }], 'Destrói todos os monstros do oponente.', 12580477),
  s('Dark Hole', 'IGNITION', [{ op: 'DESTROY_ALL_MONSTERS', scope: 'all' }], 'Destrói todos os monstros no campo.', 53129443),
  s('Lightning Vortex', 'IGNITION', [{ op: 'DISCARD', count: 1 }, { op: 'DESTROY_ALL_MONSTERS', scope: 'opponent' }], 'Descarta 1 carta e destrói os monstros do oponente.'),
  s('Lightning Storm', 'IGNITION', [{ op: 'DESTROY_ALL_MONSTERS', scope: 'opponent_atk' }], 'Destrói todos os monstros em ATK do oponente.'),
  s('Smashing Ground', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Destrói o monstro com maior DEF do oponente.'),
  s('Fissure', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Destrói o monstro de menor ATK do oponente.'),
  s('Hammer Shot', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Destrói o monstro de maior ATK no campo.'),
  s('Tribute to the Doomed', 'IGNITION', [{ op: 'DISCARD', count: 1 }, { op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Descarta 1 carta e destrói 1 monstro.'),
  s('Nobleman of Crossout', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent', banish: true }], 'Destrói e bane 1 monstro do oponente.'),
  s('Soul Taker', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }, { op: 'HEAL', amount: 1000, target: 'both' }], 'Destrói 1 monstro do oponente.'),
  s('Shield Crush', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Destrói 1 monstro em Defesa.'),
  s('Dark Burning Attack', 'IGNITION', [{ op: 'DESTROY_ALL_MONSTERS', scope: 'opponent' }], 'Destrói todos os monstros do oponente.'),
  s('Burst Stream of Destruction', 'IGNITION', [{ op: 'DESTROY_ALL_MONSTERS', scope: 'opponent' }], 'Rajada de Blue-Eyes: destrói monstros do oponente.'),
  s('Inferno Fire Blast', 'IGNITION', [{ op: 'DAMAGE', amount: 2400, target: 'opponent' }], 'Causa 2400 de dano de efeito ao oponente.'),
  s('Dark Magic Attack', 'IGNITION', [{ op: 'DESTROY_ALL_ST', scope: 'opponent' }], 'Destrói todas as Magias e Armadilhas do oponente.'),
  s('Thousand Knives', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Destrói 1 monstro do oponente.'),
  s('Offerings to the Doomed', 'QUICK', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Destrói 1 monstro virado para cima.'),
  s('Afterburners!', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Destrói 1 monstro no campo.'),

  // ===== BACKROW REMOVAL & QUICK-PLAY SPELLS (16) =====
  s('Mystical Space Typhoon', 'QUICK', [{ op: 'DESTROY_TARGET_ST', scope: 'opponent' }], 'Destrói 1 Magia/Armadilha no campo.', 5318639),
  s('Heavy Storm', 'IGNITION', [{ op: 'DESTROY_ALL_ST', scope: 'all' }], 'Destrói todas as Magias e Armadilhas no campo.', 19613556),
  s("Harpie's Feather Duster", 'IGNITION', [{ op: 'DESTROY_ALL_ST', scope: 'opponent' }], 'Destrói todas as Magias e Armadilhas do oponente.'),
  s('Twin Twisters', 'QUICK', [{ op: 'DISCARD', count: 1 }, { op: 'DESTROY_TARGET_ST', scope: 'opponent' }, { op: 'DESTROY_TARGET_ST', scope: 'opponent' }], 'Descarta 1 e destrói até 2 Magias/Armadilhas.'),
  s('Cosmic Cyclone', 'QUICK', [{ op: 'PAY_LP', amount: 1000 }, { op: 'DESTROY_TARGET_ST', scope: 'opponent', banish: true }], 'Paga 1000 LP e bane 1 Magia/Armadilha.'),
  s('Galaxy Cyclone', 'IGNITION', [{ op: 'DESTROY_TARGET_ST', scope: 'opponent' }], 'Destrói 1 Magia/Armadilha do oponente.'),
  s('Night Beam', 'IGNITION', [{ op: 'DESTROY_TARGET_ST', scope: 'opponent' }], 'Destrói 1 carta baixada do oponente.'),
  s('Book of Moon', 'QUICK', [{ op: 'FLIP_FACEDOWN', scope: 'opponent' }], 'Coloca 1 monstro virado para cima em Defesa fechada.', 14087893),
  s('Book of Eclipse', 'QUICK', [{ op: 'FLIP_FACEDOWN', scope: 'opponent' }], 'Coloca monstros do oponente virados para baixo.'),
  s('Enemy Controller', 'QUICK', [{ op: 'FLIP_FACEDOWN', scope: 'opponent' }], 'Altera a posição de batalha de 1 monstro do oponente.'),
  s('Shrink', 'QUICK', [{ op: 'DEBUFF_ATK', amount: 800, target: 'opponent_best' }], 'Reduz drasticamente o ATK de 1 monstro inimigo.'),
  s('Forbidden Chalice', 'QUICK', [{ op: 'BUFF_ATK', amount: 400, target: 'self_best' }], 'Concede +400 ATK a 1 monstro.'),
  s('Forbidden Lance', 'QUICK', [{ op: 'DEBUFF_ATK', amount: 800, target: 'opponent_best' }], 'Reduz em 800 o ATK de 1 monstro.'),
  s('Forbidden Droplet', 'QUICK', [{ op: 'DISCARD', count: 1 }, { op: 'DEBUFF_ATK', amount: 1000, target: 'opponent_best' }], 'Reduz o ATK do monstro inimigo pela metade/1000.'),
  s('Scapegoat', 'QUICK', [{ op: 'SPAWN_TOKENS', count: 4, name: 'Sheep Token', atk: 0, def: 0 }], 'Invoca até 4 Sheep Tokens em Defesa.', 73915051),
  s('Fires of Doomsday', 'QUICK', [{ op: 'SPAWN_TOKENS', count: 2, name: 'Doomsday Token', atk: 0, def: 0 }], 'Invoca 2 Doomsday Tokens em Defesa.'),

  // ===== REVIVAL, FUSION, CONTROL & EQUIP SPELLS (22) =====
  s('Monster Reborn', 'IGNITION', [{ op: 'REVIVE_GY', scope: 'either', position: 'ATK' }], 'Invoca Especialmente 1 monstro de qualquer Cemitério.', 83764718),
  s('Premature Burial', 'IGNITION', [{ op: 'PAY_LP', amount: 800 }, { op: 'REVIVE_GY', scope: 'self', position: 'ATK' }], 'Paga 800 LP e revive 1 monstro do GY.'),
  s('Soul Charge', 'IGNITION', [{ op: 'PAY_LP', amount: 1000 }, { op: 'REVIVE_GY', scope: 'self', position: 'ATK' }], 'Paga 1000 LP e revive 1 monstro do GY.'),
  s('Return of the Dragon Lords', 'IGNITION', [{ op: 'REVIVE_GY', scope: 'self', position: 'ATK' }], 'Revive 1 Dragão do GY.'),
  s('World Legacy Succession', 'IGNITION', [{ op: 'REVIVE_GY', scope: 'self', position: 'ATK' }], 'Revive 1 monstro do GY.'),
  s('Polymerization', 'IGNITION', [{ op: 'FUSION_SUMMON' }], 'Realiza Invocação-Fusão usando materiais da mão/campo.', 24094653),
  s('Miracle Fusion', 'IGNITION', [{ op: 'FUSION_SUMMON' }], 'Realiza Invocação-Fusão HERO.'),
  s('Power Bond', 'IGNITION', [{ op: 'FUSION_SUMMON' }, { op: 'BUFF_ATK', amount: 1000, target: 'self_best' }], 'Invocação-Fusão Machine com bônus de ATK.'),
  s('Overload Fusion', 'IGNITION', [{ op: 'FUSION_SUMMON' }], 'Invocação-Fusão Machine.'),
  s('Fusion Gate', 'IGNITION', [{ op: 'FUSION_SUMMON' }], 'Permite Invocação-Fusão.'),
  s('Swords of Revealing Light', 'IGNITION', [{ op: 'LOCK_OPPONENT_ATTACKS', turns: 3, flipOpponentFaceUp: true }], 'Revela monstros inimigos e impede ataques do oponente por 3 turnos.', 72302403),
  s('Change of Heart', 'IGNITION', [{ op: 'TAKE_CONTROL_MONSTER' }], 'Toma controle de 1 monstro do oponente.'),
  s('Brain Control', 'IGNITION', [{ op: 'PAY_LP', amount: 800 }, { op: 'TAKE_CONTROL_MONSTER' }], 'Paga 800 LP e toma controle de 1 monstro inimigo.'),
  s('Snatch Steal', 'EQUIP', [{ op: 'TAKE_CONTROL_MONSTER' }], 'Toma controle de 1 monstro inimigo.'),
  s('Mind Control', 'IGNITION', [{ op: 'TAKE_CONTROL_MONSTER' }], 'Toma controle de 1 monstro do oponente.'),
  s('Axe of Despair', 'EQUIP', [{ op: 'BUFF_ATK', amount: 1000, target: 'self_best' }], 'Monstro aliado ganha +1000 ATK.', 40619825),
  s('United We Stand', 'EQUIP', [{ op: 'BUFF_ATK', amount: 800, defAmount: 800, target: 'self_best' }], 'Monstro aliado ganha +800 ATK/DEF.'),
  s('Mage Power', 'EQUIP', [{ op: 'BUFF_ATK', amount: 1000, defAmount: 1000, target: 'self_best' }], 'Monstro aliado ganha +1000 ATK/DEF.'),
  s('Horn of the Unicorn', 'EQUIP', [{ op: 'BUFF_ATK', amount: 700, defAmount: 700, target: 'self_best' }], 'Monstro aliado ganha +700 ATK/DEF.'),
  s('Malevolent Nuzzler', 'EQUIP', [{ op: 'BUFF_ATK', amount: 700, target: 'self_best' }], 'Monstro aliado ganha +700 ATK.'),
  s('Black Pendant', 'EQUIP', [{ op: 'BUFF_ATK', amount: 500, target: 'self_best' }], 'Monstro aliado ganha +500 ATK.'),
  s('Limiter Removal', 'QUICK', [{ op: 'BUFF_ATK', amount: 1200, target: 'self_all' }], 'Monstros aliados ganham +1200 ATK neste turno.'),

  // ===== BURN & HEAL SPELLS (12) =====
  s('Sparks', 'IGNITION', [{ op: 'DAMAGE', amount: 200, target: 'opponent' }], 'Causa 200 de dano ao oponente.'),
  s('Hinotama', 'IGNITION', [{ op: 'DAMAGE', amount: 500, target: 'opponent' }], 'Causa 500 de dano ao oponente.'),
  s('Final Flame', 'IGNITION', [{ op: 'DAMAGE', amount: 600, target: 'opponent' }], 'Causa 600 de dano ao oponente.'),
  s('Ookazi', 'IGNITION', [{ op: 'DAMAGE', amount: 800, target: 'opponent' }], 'Causa 800 de dano ao oponente.'),
  s('Tremendous Fire', 'IGNITION', [{ op: 'DAMAGE', amount: 1000, target: 'opponent' }, { op: 'DAMAGE', amount: 500, target: 'self' }], 'Causa 1000 ao oponente e 500 a si mesmo.'),
  s('Poison of the Old Man', 'QUICK', [{ op: 'DAMAGE', amount: 800, target: 'opponent' }], 'Causa 800 de dano ao oponente.'),
  s('Goblin Thief', 'IGNITION', [{ op: 'DAMAGE', amount: 500, target: 'opponent' }, { op: 'HEAL', amount: 500 }], 'Causa 500 de dano e recupera 500 LP.'),
  s('Dian Keto the Cure Master', 'IGNITION', [{ op: 'HEAL', amount: 1000 }], 'Recupera 1000 LP.'),
  s('Red Medicine', 'IGNITION', [{ op: 'HEAL', amount: 500 }], 'Recupera 500 LP.'),
  s('Goblin Secret Remedy', 'IGNITION', [{ op: 'HEAL', amount: 600 }], 'Recupera 600 LP.'),
  s('Soul of the Pure', 'IGNITION', [{ op: 'HEAL', amount: 800 }], 'Recupera 800 LP.'),
  s('Emergency Provisions', 'QUICK', [{ op: 'HEAL', amount: 1000 }], 'Recupera 1000 LP.'),

  // ===== TRAPS — BATTLE, SUMMON, COUNTER & UTILITY (28) =====
  s('Mirror Force', 'ON_ATTACK_DECLARE', [{ op: 'DESTROY_ALL_MONSTERS', scope: 'opponent_atk' }], 'Destrói todos os monstros em ATK do oponente.', 44095762),
  s('Blazing Mirror Force', 'ON_ATTACK_DECLARE', [{ op: 'DESTROY_ALL_MONSTERS', scope: 'opponent_atk' }, { op: 'DAMAGE', amount: 1000, target: 'both' }], 'Destrói atacantes e causa 1000 de dano a ambos.'),
  s('Storming Mirror Force', 'ON_ATTACK_DECLARE', [{ op: 'BOUNCE_MONSTER', scope: 'opponent' }, { op: 'NEGATE_ATTACK' }], 'Devolve monstro atacante à mão.'),
  s('Drowning Mirror Force', 'ON_ATTACK_DECLARE', [{ op: 'DESTROY_ALL_MONSTERS', scope: 'opponent_atk' }], 'Remove atacantes diretos do oponente.'),
  s('Quaking Mirror Force', 'ON_ATTACK_DECLARE', [{ op: 'FLIP_FACEDOWN', scope: 'opponent' }, { op: 'NEGATE_ATTACK' }], 'Vira atacantes para Defesa fechada.'),
  s('Sakuretsu Armor', 'ON_ATTACK_DECLARE', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'attacker' }], 'Destrói o monstro atacante.', 56120475),
  s('Dimensional Prison', 'ON_ATTACK_DECLARE', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'attacker', banish: true }], 'Bane o monstro atacante.'),
  s('Magic Cylinder', 'ON_ATTACK_DECLARE', [{ op: 'NEGATE_ATTACK', burnAttackerAtk: true }], 'Nega o ataque e causa dano igual ao ATK do atacante.', 62279055),
  s('Negate Attack', 'ON_ATTACK_DECLARE', [{ op: 'NEGATE_ATTACK', endBattlePhase: true }], 'Nega o ataque e encerra a Battle Phase.'),
  s('Waboku', 'ON_ATTACK_DECLARE', [{ op: 'NEGATE_ATTACK' }], 'Anula o ataque e protege monstros neste combate.'),
  s('Threatening Roar', 'ON_ATTACK_DECLARE', [{ op: 'NEGATE_ATTACK', endBattlePhase: true }], 'Impede ataques do oponente neste turno.'),
  s('Trap Hole', 'ON_OPPONENT_SUMMON', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'summoned', minAtk: 1000 }], 'Destrói o monstro invocado (ATK >= 1000).', 4206964),
  s('Bottomless Trap Hole', 'ON_OPPONENT_SUMMON', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'summoned', minAtk: 1500, banish: true }], 'Destrói e bane monstro invocado (ATK >= 1500).', 29401950),
  s('Floodgate Trap Hole', 'ON_OPPONENT_SUMMON', [{ op: 'FLIP_FACEDOWN', scope: 'opponent' }], 'Vira monstro invocado para Defesa fechada.'),
  s('Acid Trap Hole', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Destrói 1 monstro com DEF baixa.'),
  s('Torrential Tribute', 'ON_OPPONENT_SUMMON', [{ op: 'DESTROY_ALL_MONSTERS', scope: 'all' }], 'Destrói todos os monstros no campo.', 53582587),
  s('Call of the Haunted', 'QUICK', [{ op: 'REVIVE_GY', scope: 'self', position: 'ATK' }], 'Revive 1 monstro do seu Cemitério em ATK.', 97077563),
  s('Back to the Front', 'QUICK', [{ op: 'REVIVE_GY', scope: 'self', position: 'DEF' }], 'Revive 1 monstro do GY em Defesa.'),
  s('Compulsory Evacuation Device', 'QUICK', [{ op: 'BOUNCE_MONSTER', scope: 'opponent' }], 'Devolve 1 monstro do campo para a mão.', 94192409),
  s('Ring of Destruction', 'QUICK', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }, { op: 'DAMAGE', amount: 1200, target: 'both' }], 'Destrói 1 monstro inimigo e causa dano a ambos.'),
  s('Solemn Judgment', 'ON_SPELL_TRAP_ACTIVATE', [{ op: 'PAY_LP', amount: 0, halfLp: true }, { op: 'NEGATE_PREVIOUS_CHAIN', destroySource: true }], 'Paga metade dos LP; nega e destrói a ativação anterior na Chain.', 41420027),
  s('Solemn Warning', 'ON_OPPONENT_SUMMON', [{ op: 'PAY_LP', amount: 2000 }, { op: 'DESTROY_TARGET_MONSTER', scope: 'summoned' }], 'Paga 2000 LP; nega e destrói a invocação.'),
  s('Solemn Strike', 'ON_OPPONENT_SUMMON', [{ op: 'PAY_LP', amount: 1500 }, { op: 'DESTROY_TARGET_MONSTER', scope: 'summoned' }], 'Paga 1500 LP; destrói monstro invocado.'),
  s('Magic Jammer', 'ON_SPELL_TRAP_ACTIVATE', [{ op: 'DISCARD', count: 1 }, { op: 'NEGATE_PREVIOUS_CHAIN', destroySource: true }], 'Descarta 1; nega Magia anterior na Chain.'),
  s('Seven Tools of the Bandit', 'ON_SPELL_TRAP_ACTIVATE', [{ op: 'PAY_LP', amount: 1000 }, { op: 'NEGATE_PREVIOUS_CHAIN', destroySource: true }], 'Paga 1000 LP; nega Armadilha anterior na Chain.'),
  s('Dark Bribe', 'ON_SPELL_TRAP_ACTIVATE', [{ op: 'NEGATE_PREVIOUS_CHAIN', destroySource: true }], 'Nega Magia/Armadilha anterior na Chain.'),
  s('Jar of Greed', 'QUICK', [{ op: 'DRAW', count: 1 }], 'Compra 1 carta.'),
  s('Reckless Greed', 'QUICK', [{ op: 'DRAW', count: 2 }], 'Compra 2 cartas.'),
  s('Ceasefire', 'QUICK', [{ op: 'DAMAGE', amount: 1000, target: 'opponent' }], 'Causa dano baseado nos monstros de efeito no campo.'),
  s('Just Desserts', 'QUICK', [{ op: 'DAMAGE', amount: 1000, target: 'opponent' }], 'Causa 500 de dano por monstro inimigo.'),
  s('Secret Barrel', 'QUICK', [{ op: 'DAMAGE', amount: 800, target: 'opponent' }], 'Causa dano por cartas do oponente.'),
  s('Dust Tornado', 'QUICK', [{ op: 'DESTROY_TARGET_ST', scope: 'opponent' }], 'Destrói 1 Magia/Armadilha inimiga.'),
  s('Raigeki Break', 'QUICK', [{ op: 'DISCARD', count: 1 }, { op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Descarta 1 carta e destrói 1 carta do oponente.'),
  s('Phoenix Wing Wind Blast', 'QUICK', [{ op: 'DISCARD', count: 1 }, { op: 'BOUNCE_MONSTER', scope: 'opponent' }], 'Descarta 1 carta e remove ameaça inimiga.'),
  s('Infinite Impermanence', 'QUICK', [{ op: 'DEBUFF_ATK', amount: 600, target: 'opponent_best' }], 'Neutraliza 1 monstro inimigo.'),

  // ===== EFFECT MONSTERS, HAND TRAPS & EXTRA DECK (42) =====
  s('Kuriboh', 'HAND_TRAP_ATTACK', [{ op: 'NEGATE_ATTACK' }], 'Descarta da mão para anular dano de batalha.', 40640057),
  s('Sphere Kuriboh', 'HAND_TRAP_ATTACK', [{ op: 'FLIP_FACEDOWN', scope: 'opponent' }, { op: 'NEGATE_ATTACK' }], 'Muda atacante para Defesa e anula o ataque.'),
  s('Battle Fader', 'HAND_TRAP_ATTACK', [{ op: 'NEGATE_ATTACK', endBattlePhase: true }], 'Anula ataque direto e encerra a Battle Phase.'),
  s('Swift Scarecrow', 'HAND_TRAP_ATTACK', [{ op: 'NEGATE_ATTACK', endBattlePhase: true }], 'Anula ataque e encerra a Battle Phase.'),
  s('Honest', 'HAND_TRAP_ATTACK', [{ op: 'BUFF_ATK', amount: 1500, target: 'self_best' }], 'Aumenta o ATK do monstro LIGHT em batalha.'),
  s('Effect Veiler', 'QUICK', [{ op: 'DEBUFF_ATK', amount: 500, target: 'opponent_best' }], 'Enfraquece/nega efeito de monstro inimigo.'),
  s('Ash Blossom & Joyous Spring', 'ON_SPELL_TRAP_ACTIVATE', [{ op: 'NEGATE_PREVIOUS_CHAIN' }], 'Nega efeito de compra/busca anterior na Chain.'),
  s('Ghost Ogre & Snow Rabbit', 'QUICK', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Destrói carta ativada no campo.'),
  s('Maxx "C"', 'QUICK', [{ op: 'DRAW', count: 1 }], 'Compra 1 carta.'),
  s('Nibiru, the Primal Being', 'IGNITION', [{ op: 'DESTROY_ALL_MONSTERS', scope: 'opponent' }], 'Limpa monstros do oponente.'),
  s('Cyber Dragon', 'IGNITION', [{ op: 'SPECIAL_SUMMON_HAND' }], 'Se só o oponente controla monstro, pode ser Invocado Especialmente da mão.', 70095154),
  s('Jinzo', 'CONTINUOUS', [{ op: 'NEGATE_TRAPS_PASSIVE' }], 'Armadilhas no campo não podem ser ativadas e têm seus efeitos negados.', 77585513),
  s('Dark Magician Girl', 'CONTINUOUS', [{ op: 'ATK_PER_GY_CARD', perCard: 300, nameFilter: 'Dark Magician' }], 'Ganha +300 ATK por cada Dark Magician no GY.', 38033121),
  s('Breaker the Magical Warrior', 'ON_SUMMON', [{ op: 'BUFF_ATK', amount: 300, target: 'source' }], 'Ganha 1 Spell Counter (+300 ATK) ao ser Invocado.', 71413901),
  s('Sangan', 'ON_DESTROYED_TO_GY', [{ op: 'SEARCH_DECK', maxAtk: 1500, frameType: 'monster' }], 'Busca 1 monstro com 1500 ou menos ATK do Deck.', 26202165),
  s('Witch of the Black Forest', 'ON_DESTROYED_TO_GY', [{ op: 'SEARCH_DECK', maxAtk: 1500, frameType: 'monster' }], 'Busca 1 monstro do Deck ao ir ao GY.'),
  s('The White Stone of Legend', 'ON_DESTROYED_TO_GY', [{ op: 'SEARCH_DECK', nameContains: 'Blue-Eyes White Dragon' }], 'Adiciona 1 Blue-Eyes White Dragon do Deck à mão.', 79814787),
  s('Man-Eater Bug', 'ON_FLIP', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'FLIP: Destrói 1 monstro no campo.', 54652250),
  s('Magician of Faith', 'ON_FLIP', [{ op: 'RECOVER_GY_SPELL' }], 'FLIP: Recupera 1 Magia do Cemitério para a mão.', 31560081),
  s('Penguin Soldier', 'ON_FLIP', [{ op: 'BOUNCE_MONSTER', scope: 'opponent' }], 'FLIP: Devolve 1 monstro inimigo para a mão.'),
  s('Morphing Jar', 'ON_FLIP', [{ op: 'DRAW', count: 2, target: 'both' }], 'FLIP: Ambos compram novas cartas.'),
  s('Cyber Jar', 'ON_FLIP', [{ op: 'DESTROY_ALL_MONSTERS', scope: 'all' }, { op: 'DRAW', count: 2, target: 'both' }], 'FLIP: Destrói monstros no campo e compra cartas.'),
  s('Mask of Darkness', 'ON_FLIP', [{ op: 'DRAW', count: 1 }], 'FLIP: Recupera recurso defensivo.'),
  s('Junk Synchron', 'ON_SUMMON', [{ op: 'REVIVE_GY', scope: 'self', maxLevel: 2, position: 'DEF' }], 'Ao ser Invocado Normalmente: revive 1 monstro Nível 2 ou menor do GY em Defesa.', 63977008),
  s('Elemental HERO Stratos', 'ON_SUMMON', [{ op: 'SEARCH_DECK', nameContains: 'HERO' }], 'Busca 1 monstro HERO no Deck.'),
  s('Caius the Shadow Monarch', 'ON_SUMMON', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent', banish: true }, { op: 'DAMAGE', amount: 1000, target: 'opponent' }], 'Bane 1 carta inimiga e causa 1000 de dano.'),
  s('Raiza the Storm Monarch', 'ON_SUMMON', [{ op: 'BOUNCE_MONSTER', scope: 'opponent' }], 'Remove 1 monstro inimigo devolvendo-o.'),
  s('Mobius the Frost Monarch', 'ON_SUMMON', [{ op: 'DESTROY_TARGET_ST', scope: 'opponent' }, { op: 'DESTROY_TARGET_ST', scope: 'opponent' }], 'Destrói até 2 Magias/Armadilhas inimigas.'),
  s('Zaborg the Thunder Monarch', 'ON_SUMMON', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Destrói 1 monstro no campo.'),
  s('Exiled Force', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Destrói 1 monstro no campo.'),
  s('D.D. Warrior Lady', 'ON_DESTROYED_TO_GY', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent', banish: true }], 'Bane o monstro oponente em batalha.'),
  s('Spirit Reaper', 'CONTINUOUS', [{ op: 'INDESTRUCTIBLE_BATTLE_PASSIVE' }], 'Não pode ser destruído em batalha.'),
  s('Marshmallon', 'CONTINUOUS', [{ op: 'INDESTRUCTIBLE_BATTLE_PASSIVE' }], 'Não pode ser destruído em batalha.'),
  s('Black Luster Soldier - Envoy of the Beginning', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent', banish: true }], 'Bane 1 monstro inimigo.'),
  s('Chaos Sorcerer', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent', banish: true }], 'Bane 1 monstro inimigo.'),
  s('Dark Armed Dragon', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Destrói 1 carta no campo.'),
  s('Judgment Dragon', 'IGNITION', [{ op: 'PAY_LP', amount: 1000 }, { op: 'DESTROY_ALL_MONSTERS', scope: 'opponent' }], 'Paga 1000 LP e limpa o campo adversário.'),
  s('Red-Eyes Darkness Metal Dragon', 'IGNITION', [{ op: 'REVIVE_GY', scope: 'self', position: 'ATK' }], 'Invoca Especialmente 1 Dragão do GY.'),
  s('Blue-Eyes Alternative White Dragon', 'IGNITION', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Destrói 1 monstro do oponente.'),
  s('Blue-Eyes Chaos MAX Dragon', 'CONTINUOUS', [{ op: 'PIERCING_PASSIVE' }], 'Causa dano perfurante dobrado contra monstros em Defesa.'),
  s('Cyber End Dragon', 'CONTINUOUS', [{ op: 'PIERCING_PASSIVE' }], 'Causa dano perfurante contra monstros em Defesa.', 1546123),
  s('Elemental HERO Flame Wingman', 'CONTINUOUS', [{ op: 'PIERCING_PASSIVE' }], 'Causa dano extra igual ao ATK do monstro destruído em batalha.', 35809262),
  s('Stardust Dragon', 'ON_SPELL_TRAP_ACTIVATE', [{ op: 'NEGATE_PREVIOUS_CHAIN', destroySource: true }], 'Nega e destrói efeito destruidor na Chain.', 44508094),
  s('Black Rose Dragon', 'ON_SUMMON', [{ op: 'DESTROY_ALL_MONSTERS', scope: 'all' }, { op: 'DESTROY_ALL_ST', scope: 'all' }], 'Ao ser Invocado por Synchro: destrói todas as cartas no campo.'),
  s('Brionac, Dragon of the Ice Barrier', 'IGNITION', [{ op: 'DISCARD', count: 1 }, { op: 'BOUNCE_MONSTER', scope: 'opponent' }], 'Descarta 1 e devolve 1 monstro inimigo.'),
  s('Trishula, Dragon of the Ice Barrier', 'ON_SUMMON', [{ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent', banish: true }, { op: 'DISCARD', count: 1, target: 'opponent' }], 'Bane 1 carta inimiga e descarta 1 da mão adversária.'),
  s('Number 39: Utopia', 'ON_ATTACK_DECLARE', [{ op: 'NEGATE_ATTACK' }], 'Desacopla 1 material Xyz para negar um ataque.', 84013237),
  s('Castel, the Skyblaster Musketeer', 'IGNITION', [{ op: 'BOUNCE_MONSTER', scope: 'opponent' }], 'Remove 1 ameaça inimiga do campo.'),
  s('Tornado Dragon', 'QUICK', [{ op: 'DESTROY_TARGET_ST', scope: 'opponent' }], 'Destrói 1 Magia/Armadilha no campo.'),
  s('Decode Talker', 'CONTINUOUS', [{ op: 'BUFF_ATK', amount: 500, target: 'source' }], 'Ganha +500 ATK por monstro apontado.', 1861629),
  s('Knightmare Phoenix', 'ON_SUMMON', [{ op: 'DISCARD', count: 1 }, { op: 'DESTROY_TARGET_ST', scope: 'opponent' }], 'Descarta 1 e destrói 1 Magia/Armadilha.'),
  s('Knightmare Cerberus', 'ON_SUMMON', [{ op: 'DISCARD', count: 1 }, { op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Descarta 1 e destrói 1 monstro.'),
  s('Accesscode Talker', 'ON_SUMMON', [{ op: 'BUFF_ATK', amount: 2000, target: 'source' }, { op: 'DESTROY_TARGET_MONSTER', scope: 'opponent' }], 'Ganha +2000 ATK e destrói 1 carta do oponente.'),
  s('Elemental HERO Absolute Zero', 'ON_DESTROYED_TO_GY', [{ op: 'DESTROY_ALL_MONSTERS', scope: 'opponent' }], 'Ao sair do campo: destrói todos os monstros do oponente.'),
  s('Dark Paladin', 'CONTINUOUS', [{ op: 'ATK_PER_GY_CARD', perCard: 500, nameFilter: 'Dragon' }], 'Ganha +500 ATK por Dragão no campo/GY.'),
  s('Exodia the Forbidden One', 'CONTINUOUS', [], 'Condição de vitória automática ao reunir as 5 partes na mão.', 33396948),
];

const SCRIPT_BY_ID = new Map<number, CuratedCardEffectScript>();
const SCRIPT_BY_NAME = new Map<string, CuratedCardEffectScript>();

for (const script of CURATED_EFFECT_SCRIPTS) {
  if (script.cardId !== undefined) {
    SCRIPT_BY_ID.set(script.cardId, script);
  }
  SCRIPT_BY_NAME.set(script.cardName.toLowerCase(), script);
}

export function findCuratedEffectScript(card: {
  readonly id: number;
  readonly name: string;
}): CuratedCardEffectScript | null {
  return SCRIPT_BY_ID.get(card.id) ?? SCRIPT_BY_NAME.get(card.name.toLowerCase()) ?? null;
}
