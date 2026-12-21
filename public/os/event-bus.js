/**
 * Cyberdeck OS Internal Event Bus (REA decoupled pub/sub).
 * Shared across native windows (Comms), taskbar widgets, and launcher modules.
 */
(function () {
  'use strict';

  const listeners = new Map();

  const bus = {
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(handler);
      return () => bus.off(event, handler);
    },
    off(event, handler) {
      const set = listeners.get(event);
      if (set) set.delete(handler);
    },
    emit(event, payload) {
      const set = listeners.get(event);
      if (!set) return;
      for (const fn of Array.from(set)) {
        try {
          fn(payload);
        } catch (err) {
          console.error(`[CyberdeckOS bus] handler error on "${event}":`, err);
        }
      }
    },
  };

  window.CyberdeckOS = window.CyberdeckOS || {};
  window.CyberdeckOS.bus = bus;
})();
