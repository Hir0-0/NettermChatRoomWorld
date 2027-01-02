/**
 * Definição dos 4 Biomas do modo PokéRogue (10 ondas por bioma):
 *  - Ondas 1–4 e 6–9: Duelistas comuns
 *  - Onda 5: Mini-Boss / Rival temático
 *  - Onda 10: Líder de Bioma (Boss) com carta assinatura e habilidade passiva
 */

export const WAVES_PER_BIOME = 10;

export const BIOMES = [
  {
    id: 'domino_city',
    name: 'Domino City',
    subtitle: 'Ruas iluminadas da capital dos duelos',
    themeClass: 'biome-domino',
    accent: '#38bdf8',
    preferredRaces: ['Dragon', 'Spellcaster', 'Warrior'],
    preferredAttributes: ['LIGHT', 'EARTH'],
    apiArchetypeQuery: 'Blue-Eyes',
    commonDuelists: [
      { name: 'Joey Street', title: 'Duelista Urbano', quote: 'Vamos resolver isso rápido!' },
      { name: 'Mako Harbor', title: 'Caçador do Cais', quote: 'Meu deck não vacila na primeira onda.' },
      { name: 'Rex Raptor', title: 'Tático de Rua', quote: 'Força bruta sempre decide.' },
      { name: 'Mai Skylane', title: 'Duelista Veloz', quote: 'Tente acompanhar meu ritmo!' },
    ],
    miniBoss: {
      name: 'Seto Rival // Prototype',
      title: 'Rival da Onda 5',
      quote: 'Dragões de elite não perdem para amadores.',
      signatureCardId: 70781052,
      passive: { id: 'rival_edge', name: 'Orgulho do Rival', desc: 'Monstros do Rival ganham +150 ATK.' },
      lpBonus: 500,
    },
    boss: {
      name: 'Kaiba // Imperador de Domino',
      title: 'Líder de Bioma · Onda 10',
      quote: 'Contemple o poder absoluto de Blue-Eyes White Dragon!',
      signatureCardId: 89631139,
      passive: { id: 'boss_domino', name: 'Domínio Dracônico', desc: 'Monstros do Boss ganham +250 ATK e ele começa com +1 carta.' },
      lpBonus: 1200,
    },
  },
  {
    id: 'duel_academy',
    name: 'Academia de Duelos',
    subtitle: 'Arena escolar de Fusões e Heróis Elementais',
    themeClass: 'biome-academy',
    accent: '#f59e0b',
    preferredRaces: ['Warrior', 'Spellcaster', 'Machine'],
    preferredAttributes: ['LIGHT', 'FIRE', 'EARTH'],
    apiArchetypeQuery: 'Elemental HERO',
    commonDuelists: [
      { name: 'Slifer Rookie', title: 'Cadete Vermelho', quote: 'Hora do jogo! Vamos com tudo!' },
      { name: 'Ra Tactician', title: 'Estrategista Amarelo', quote: 'Estudei todos os seus combos.' },
      { name: 'Obelisk Duelist', title: 'Elite Azul', quote: 'Mostre se merece avançar de bioma.' },
      { name: 'Chazz Striker', title: 'Desafiante da Ilha', quote: 'Prepare-se para perder seus LP!' },
    ],
    miniBoss: {
      name: 'Alexis // Lâmina Cibernética',
      title: 'Rival da Onda 5',
      quote: 'Precisão e velocidade acima de tudo.',
      signatureCardId: 38033121,
      passive: { id: 'academy_tempo', name: 'Ritmo Acadêmico', desc: 'Rival ganha +200 ATK em combate.' },
      lpBonus: 700,
    },
    boss: {
      name: 'Crowler & Jaden // Reitor Supremo',
      title: 'Líder de Bioma · Onda 10',
      quote: 'A prova final começa agora — sobreviva se puder!',
      signatureCardId: 46986414,
      passive: { id: 'boss_academy', name: 'Graduação de Elite', desc: 'Monstros do Boss ganham +300 ATK e restauram 200 LP por turno.' },
      lpBonus: 1500,
    },
  },
  {
    id: 'shadow_realm',
    name: 'Reino das Sombras',
    subtitle: 'Dimensão abissal onde cada LP perdido ecoa',
    themeClass: 'biome-shadow',
    accent: '#ef4444',
    preferredRaces: ['Fiend', 'Spellcaster', 'Zombie', 'Dragon'],
    preferredAttributes: ['DARK'],
    apiArchetypeQuery: 'Dark Magician',
    commonDuelists: [
      { name: 'Umbra Stalker', title: 'Sentinela Sombria', quote: 'As sombras drenam sua energia...' },
      { name: 'Necro Acolyte', title: 'Invocador do Abismo', quote: 'Seu Cemitério alimenta minha força.' },
      { name: 'Gloom Trickster', title: 'Mestre de Armadilhas', quote: 'Cuidado onde pisa na Battle Phase.' },
      { name: 'Dusk Knight', title: 'Cavaleiro do Crepúsculo', quote: 'Ninguém sai ileso deste bioma.' },
    ],
    miniBoss: {
      name: 'Bakura // Ladrão Oculto',
      title: 'Rival da Onda 5',
      quote: 'Um jogo das sombras com apostas reais!',
      signatureCardId: 74677422,
      passive: { id: 'shadow_drain', name: 'Dreno Sombrio', desc: 'Causa 200 de dano no início do duelo e +200 ATK.' },
      lpBonus: 900,
    },
    boss: {
      name: 'Marik // Senhor das Trevas',
      title: 'Líder de Bioma · Onda 10',
      quote: 'Seus Pontos de Vida serão reduzidos a cinzas!',
      signatureCardId: 74677422,
      passive: { id: 'boss_shadow', name: 'Maldição Milenar', desc: 'Causa 300 de dano no início do duelo e +350 ATK aos monstros do Boss.' },
      lpBonus: 1800,
    },
  },
  {
    id: 'cyber_network',
    name: 'Rede Cibernética',
    subtitle: 'Núcleo holográfico de alta frequência',
    themeClass: 'biome-cyber',
    accent: '#10b981',
    preferredRaces: ['Machine', 'Cyberse', 'Dragon'],
    preferredAttributes: ['LIGHT', 'WIND', 'DARK'],
    apiArchetypeQuery: 'Cyber Dragon',
    commonDuelists: [
      { name: 'Node-04 // Proxy', title: 'Firewall Autônomo', quote: 'Protocolo de duelo inicializado.' },
      { name: 'Pulse Runner', title: 'Hacker de Link', quote: 'Latência zero, dano máximo.' },
      { name: 'Vector-X', title: 'Sentinela Digital', quote: 'Calculando sua taxa de derrota...' },
      { name: 'Glitch Warden', title: 'Guardião de Dados', quote: 'Seus hologramas serão corrompidos.' },
    ],
    miniBoss: {
      name: 'Zane // Protocolo Cyber',
      title: 'Rival da Onda 5',
      quote: 'Cyber Dragon não conhece misericórdia.',
      signatureCardId: 70095154,
      passive: { id: 'cyber_overclock', name: 'Overclock 2.0', desc: 'Monstros do Rival recebem +250 ATK.' },
      lpBonus: 1100,
    },
    boss: {
      name: 'A.I. APEX // Arquiteto da Rede',
      title: 'Líder Final · Onda 10',
      quote: 'Simulação máxima atingida. Mostre seu verdadeiro deck!',
      signatureCardId: 89631139,
      passive: { id: 'boss_cyber', name: 'Sobrecarga Quântica', desc: 'Boss ganha +400 ATK global e compra +1 carta inicial.' },
      lpBonus: 2200,
    },
  },
];

export function getBiomeForWave(globalWave) {
  const safeWave = Math.max(1, Number(globalWave) || 1);
  const biomeIndex = Math.floor((safeWave - 1) / WAVES_PER_BIOME) % BIOMES.length;
  const waveInBiome = ((safeWave - 1) % WAVES_PER_BIOME) + 1;
  const cycle = Math.floor((safeWave - 1) / (WAVES_PER_BIOME * BIOMES.length)) + 1;
  const biome = BIOMES[biomeIndex];

  let role = 'common';
  let opponent = biome.commonDuelists[(waveInBiome - 1) % biome.commonDuelists.length];
  let passive = null;
  let signatureCardId = null;
  let enemyLp = 2400 + (safeWave - 1) * 180 + (cycle - 1) * 800;

  if (waveInBiome === 5) {
    role = 'miniboss';
    opponent = biome.miniBoss;
    passive = biome.miniBoss.passive;
    signatureCardId = biome.miniBoss.signatureCardId;
    enemyLp = 3200 + biomeIndex * 400 + biome.miniBoss.lpBonus + (cycle - 1) * 1000;
  } else if (waveInBiome === 10) {
    role = 'boss';
    opponent = biome.boss;
    passive = biome.boss.passive;
    signatureCardId = biome.boss.signatureCardId;
    enemyLp = 4000 + biomeIndex * 500 + biome.boss.lpBonus + (cycle - 1) * 1400;
  }

  return {
    globalWave: safeWave,
    biomeIndex,
    waveInBiome,
    cycle,
    biome,
    role,
    opponent,
    passive,
    signatureCardId,
    enemyLp,
  };
}
