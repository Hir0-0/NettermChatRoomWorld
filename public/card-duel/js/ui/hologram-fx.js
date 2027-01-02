/**
 * Etapa 2 — Motor Visual de Hologramas 2.5D & Juice de Combate (`hologram-fx.js`).
 * - Projeção de monstros acima do tabuleiro com `image_url_cropped` + brilho por atributo + scanlines.
 * - Personagens holográficos laterais (Jogador, Duelista, Rival Onda 5, Boss Onda 10) com reações.
 * - Dash de ataque, screen shake proporcional ao dano, números flutuantes e dissolução em partículas/glitch.
 */

export const ATTRIBUTE_VISUALS = {
  LIGHT: { color: '#fbbf24', glow: 'rgba(251, 191, 36, 0.45)', label: 'LUZ' },
  DARK: { color: '#f43f5e', glow: 'rgba(244, 63, 94, 0.45)', label: 'TREVAS' },
  FIRE: { color: '#fb923c', glow: 'rgba(251, 146, 60, 0.48)', label: 'FOGO' },
  WATER: { color: '#38bdf8', glow: 'rgba(56, 189, 248, 0.46)', label: 'ÁGUA' },
  EARTH: { color: '#d97706', glow: 'rgba(217, 119, 6, 0.45)', label: 'TERRA' },
  WIND: { color: '#34d399', glow: 'rgba(52, 211, 153, 0.45)', label: 'VENTO' },
  DIVINE: { color: '#fde047', glow: 'rgba(253, 224, 71, 0.55)', label: 'DIVINO' },
};

export function getAttributeVisual(attribute) {
  const key = String(attribute || 'LIGHT').toUpperCase();
  return ATTRIBUTE_VISUALS[key] || ATTRIBUTE_VISUALS.LIGHT;
}

function escapeAttr(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Gera a projeção holográfica 2.5D de um monstro virado para cima sobre a carta no tabuleiro.
 */
export function renderMonsterHologramHtml({ mon, cardDef, isNewSummon = false, fallbackSvg = '' }) {
  if (!mon || mon.faceDown || !cardDef) return '';
  const attr = getAttributeVisual(cardDef.attribute);
  const croppedUrl = cardDef.imageCropped || cardDef.card_images?.[0]?.image_url_cropped || cardDef.imageSmall || fallbackSvg;
  const isDef = mon.position === 'DEF';
  const statLine = isDef ? `DEF ${mon.currentDef}` : `ATK ${mon.currentAtk}`;

  return `
    <div
      class="cd-monster-holo ${isDef ? 'is-defense' : ''} ${isNewSummon ? 'is-summoning' : ''}"
      data-holo-inst="${escapeAttr(mon.instanceId)}"
      style="--holo-color:${attr.color};--holo-glow:${attr.glow};"
    >
      <div class="cd-monster-holo__ring"></div>
      <div class="cd-monster-holo__beam"></div>
      <div class="cd-monster-holo__sprite-wrap">
        <img
          class="cd-monster-holo__img"
          src="${escapeAttr(croppedUrl)}"
          onerror="this.src='${fallbackSvg}'"
          alt="${escapeAttr(cardDef.name)}"
        />
        <div class="cd-monster-holo__scanlines"></div>
      </div>
      <div class="cd-monster-holo__plate">${statLine}</div>
    </div>
  `;
}

/**
 * Gera retrato vetorial holográfico estilizado para Jogador, Duelista Comum, Rival (Onda 5) ou Boss (Onda 10).
 */
export function renderDuelistAvatarSvg({ side = 'player', role = 'common', color = '#38bdf8' }) {
  const isBoss = side === 'enemy' && role === 'boss';
  const isRival = side === 'enemy' && role === 'miniboss';
  const stroke = escapeAttr(color);

  const crown = isBoss
    ? `<path d="M26 28 L34 12 L48 22 L62 12 L70 28 Z" fill="${stroke}" fill-opacity="0.32" stroke="${stroke}" stroke-width="2"/>`
    : isRival
      ? `<path d="M28 30 L48 16 L68 30" fill="none" stroke="${stroke}" stroke-width="2.5"/>`
      : '';

  const visor =
    side === 'player'
      ? `<rect x="33" y="40" width="30" height="8" rx="4" fill="${stroke}" fill-opacity="0.55"/>`
      : `<polygon points="32,40 64,40 60,48 36,48" fill="${stroke}" fill-opacity="0.6"/>`;

  const duelDisk =
    side === 'player'
      ? `<path d="M62 84 L86 76 L90 86 L66 94 Z" fill="${stroke}" fill-opacity="0.35" stroke="${stroke}" stroke-width="1.8"/>`
      : `<path d="M34 84 L10 76 L6 86 L30 94 Z" fill="${stroke}" fill-opacity="0.35" stroke="${stroke}" stroke-width="1.8"/>`;

  return `
    <svg viewBox="0 0 96 136" width="96" height="136" aria-hidden="true">
      <defs>
        <linearGradient id="holoGrad_${side}_${role}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${stroke}" stop-opacity="0.85"/>
          <stop offset="100%" stop-color="${stroke}" stop-opacity="0.16"/>
        </linearGradient>
      </defs>
      ${crown}
      <circle cx="48" cy="44" r="18" fill="url(#holoGrad_${side}_${role})" stroke="${stroke}" stroke-width="2"/>
      ${visor}
      <path d="M24 122 C24 84, 34 68, 48 68 C62 68, 72 84, 72 122 Z" fill="url(#holoGrad_${side}_${role})" stroke="${stroke}" stroke-width="2"/>
      <path d="M36 70 L48 92 L60 70" fill="none" stroke="${stroke}" stroke-width="1.8" opacity="0.85"/>
      ${duelDisk}
    </svg>
  `;
}

/**
 * Executa animações de combate e reações no DOM da arena a partir dos eventos do motor 3x3.
 * Escala automaticamente as durações conforme velocidade `1x` ou `2x`.
 */
export function playDuelEventsFx({ arenaEl, events = [], speed = 1, cardLookup, fallbackSvg = '' }) {
  if (!arenaEl || !Array.isArray(events) || events.length === 0) return;

  const mult = speed === 2 ? 0.5 : 1;
  const floatLayer = arenaEl.querySelector('#cd-float-layer');

  const triggerDuelistReaction = (side, cls) => {
    const el = arenaEl.querySelector(`[data-holo-duelist="${side}"]`);
    if (!el) return;
    el.classList.remove('react-hit', 'react-boss', 'react-heal');
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), Math.round(700 * mult));
  };

  const spawnFloatText = (text, classes) => {
    if (!floatLayer) return;
    const node = document.createElement('div');
    node.className = `cd-float-num ${classes}`;
    node.textContent = text;
    floatLayer.appendChild(node);
    setTimeout(() => node.remove(), Math.round(980 * mult));
  };

  const spawnDissolveBurst = (side, slotIdx, cardDef) => {
    const slotEl = arenaEl.querySelector(`[data-slot-side="${side}"][data-slot-idx="${slotIdx}"]`);
    if (!slotEl) return;
    const attr = getAttributeVisual(cardDef?.attribute);
    const imgUrl = cardDef?.imageCropped || cardDef?.imageSmall || fallbackSvg;

    const burst = document.createElement('div');
    burst.className = 'cd-dissolve-burst';
    burst.style.setProperty('--holo-color', attr.color);

    const ghost = document.createElement('div');
    ghost.className = 'cd-dissolve-ghost';
    if (imgUrl) ghost.style.backgroundImage = `url("${imgUrl}")`;
    burst.appendChild(ghost);

    const vectors = [
      [-36, -42], [-18, -54], [0, -60], [20, -52], [38, -40],
      [-42, -16], [42, -18], [-24, 14], [24, 12], [0, -24],
    ];
    for (const [dx, dy] of vectors) {
      const shard = document.createElement('span');
      shard.className = 'cd-dissolve-shard';
      shard.style.setProperty('--dx', `${dx}px`);
      shard.style.setProperty('--dy', `${dy}px`);
      burst.appendChild(shard);
    }

    slotEl.appendChild(burst);
    setTimeout(() => burst.remove(), Math.round(640 * mult));
  };

  for (const ev of events) {
    if (ev.kind === 'SUMMON' && !ev.faceDown) {
      const def = cardLookup?.(ev.cardId);
      if (def && (def.level ?? 4) >= 5) {
        triggerDuelistReaction(ev.side, 'react-boss');
      }
    } else if (ev.kind === 'ATTACK') {
      const slotEl = arenaEl.querySelector(`[data-slot-side="${ev.side}"][data-slot-idx="${ev.attackerSlot}"]`);
      const holoEl = slotEl?.querySelector('.cd-monster-holo');
      if (holoEl) {
        const dashCls = ev.side === 'player' ? 'is-dash-up' : 'is-dash-down';
        holoEl.classList.remove('is-dash-up', 'is-dash-down');
        void holoEl.offsetWidth;
        holoEl.classList.add(dashCls);
        setTimeout(() => holoEl.classList.remove(dashCls), Math.round(460 * mult));
      }
    } else if (ev.kind === 'DAMAGE') {
      const amt = Number(ev.amount || 0);
      spawnFloatText(`-${amt}`, `cd-float-num--${ev.side} cd-float-num--damage`);
      triggerDuelistReaction(ev.side, 'react-hit');

      const shakeCls = amt >= 1000 ? 'is-shake-heavy' : 'is-shake-light';
      arenaEl.classList.remove('is-shake-light', 'is-shake-heavy');
      void arenaEl.offsetWidth;
      arenaEl.classList.add(shakeCls);
      setTimeout(() => arenaEl.classList.remove(shakeCls), Math.round(480 * mult));
    } else if (ev.kind === 'HEAL') {
      const amt = Number(ev.amount || 0);
      spawnFloatText(`+${amt}`, `cd-float-num--${ev.side} cd-float-num--heal`);
      triggerDuelistReaction(ev.side, 'react-heal');
    } else if (ev.kind === 'DESTROY') {
      const def = cardLookup?.(ev.cardId);
      spawnDissolveBurst(ev.side, ev.slot, def);
    } else if (ev.kind === 'TRAP_TRIGGER') {
      spawnFloatText(`⚡ ${ev.text || 'ARMADILHA!'}`, 'cd-float-num--trap');
    }
  }
}
