/**
 * Cyberdeck OS — Native Browser Gamepad API Manager (USB / Bluetooth).
 *
 * Supports Xbox, PlayStation DualSense/DualShock, 8BitDo, Switch Pro and generic
 * Standard Gamepad HID devices plugged into or paired with the PC.
 *
 * Emits normalized events on window.CyberdeckOS.bus:
 *  - 'gamepad:connected'    ({ index, id, shortName, count })
 *  - 'gamepad:disconnected' ({ index, id, count })
 *  - 'gamepad:dir'          ({ index, id, direction })  // 'up'|'down'|'left'|'right'|null
 *  - 'gamepad:button'       ({ index, id, button, pressed }) // A,B,X,Y,L,R,START,SELECT
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});
  const AXIS_DEADZONE = 0.38;

  const STANDARD_BUTTON_MAP = [
    [0, 'A'],
    [1, 'B'],
    [2, 'X'],
    [3, 'Y'],
    [4, 'L'],
    [5, 'R'],
    [8, 'SELECT'],
    [9, 'START'],
  ];

  const tracked = new Map(); // gamepadIndex -> { id, shortName, dir, buttons: Map<string, boolean> }
  let rafId = null;

  function shortenGamepadName(id, index) {
    const clean = String(id || '').replace(/\s*\([^)]*\)/g, '').trim();
    if (!clean) return `Gamepad ${index + 1}`;
    return clean.slice(0, 20);
  }

  function readCardinalDirection(gp) {
    const b = gp.buttons || [];
    if (b[12]?.pressed) return 'up';
    if (b[13]?.pressed) return 'down';
    if (b[14]?.pressed) return 'left';
    if (b[15]?.pressed) return 'right';

    const ax = gp.axes?.[0] ?? 0;
    const ay = gp.axes?.[1] ?? 0;
    if (Math.hypot(ax, ay) < AXIS_DEADZONE) return null;
    if (Math.abs(ax) >= Math.abs(ay)) {
      return ax > 0 ? 'right' : 'left';
    }
    return ay > 0 ? 'down' : 'up';
  }

  function listConnected() {
    const result = [];
    for (const [index, entry] of tracked.entries()) {
      result.push({ index, id: entry.id, shortName: entry.shortName });
    }
    return result.sort((a, b) => a.index - b.index);
  }

  function ensurePolling() {
    if (rafId !== null || tracked.size === 0) return;
    rafId = requestAnimationFrame(pollLoop);
  }

  function stopPollingIfIdle() {
    if (tracked.size === 0 && rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function pollLoop() {
    rafId = null;
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return;
    }

    const pads = navigator.getGamepads();
    for (const [index, state] of tracked.entries()) {
      const gp = pads[index];
      if (!gp || !gp.connected) continue;

      const nextDir = readCardinalDirection(gp);
      if (nextDir !== state.dir) {
        state.dir = nextDir;
        OS.bus?.emit('gamepad:dir', { index, id: state.id, direction: nextDir });
      }

      for (const [btnIdx, btnName] of STANDARD_BUTTON_MAP) {
        const pressed = Boolean(gp.buttons?.[btnIdx]?.pressed);
        const prev = state.buttons.get(btnName) || false;
        if (pressed !== prev) {
          state.buttons.set(btnName, pressed);
          OS.bus?.emit('gamepad:button', {
            index,
            id: state.id,
            button: btnName,
            pressed,
          });
        }
      }
    }

    if (tracked.size > 0) {
      rafId = requestAnimationFrame(pollLoop);
    }
  }

  function registerGamepad(gp) {
    if (!gp) return;
    const shortName = shortenGamepadName(gp.id, gp.index);
    if (!tracked.has(gp.index)) {
      tracked.set(gp.index, {
        id: gp.id,
        shortName,
        dir: null,
        buttons: new Map(),
      });
      OS.bus?.emit('gamepad:connected', {
        index: gp.index,
        id: gp.id,
        shortName,
        count: tracked.size,
      });
    }
    ensurePolling();
  }

  function unregisterGamepad(gp) {
    if (!gp) return;
    const existing = tracked.get(gp.index);
    if (!existing) return;
    if (existing.dir !== null) {
      OS.bus?.emit('gamepad:dir', { index: gp.index, id: existing.id, direction: null });
    }
    tracked.delete(gp.index);
    OS.bus?.emit('gamepad:disconnected', {
      index: gp.index,
      id: existing.id,
      count: tracked.size,
    });
    stopPollingIfIdle();
  }

  function scanInitialGamepads() {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return;
    }
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
      if (pads[i]?.connected) {
        registerGamepad(pads[i]);
      }
    }
  }

  function init() {
    window.addEventListener('gamepadconnected', (ev) => registerGamepad(ev.gamepad));
    window.addEventListener('gamepaddisconnected', (ev) => unregisterGamepad(ev.gamepad));
    scanInitialGamepads();
  }

  OS.gamepad = {
    listConnected,
    scan: scanInitialGamepads,
    isSupported: () => typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function',
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
