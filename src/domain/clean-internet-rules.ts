/**
 * Regras puras de domínio para o pilar "Internet Limpa" do Adão (ZERO I/O).
 *
 * Contém:
 *  - Listas curadas compatíveis com CDP Network.setBlockedURLs (anúncios, rastreadores,
 *    session replay, telemetria e coletores de fingerprint — inspiração EasyList/EasyPrivacy).
 *  - Higienizador de parâmetros de rastreio em URLs (utm_*, fbclid, gclid, msclkid, etc.).
 *  - Gerador de script de endurecimento Anti-Fingerprint + proteção contra vazamento WebRTC.
 */

export interface CleanInternetRuleSet {
  readonly ads: readonly string[];
  readonly analytics: readonly string[];
  readonly socialTrackers: readonly string[];
  readonly fingerprinting: readonly string[];
  readonly telemetry: readonly string[];
}

export const CLEAN_INTERNET_RULES: CleanInternetRuleSet = {
  ads: [
    '*://*.doubleclick.net/*',
    '*://*.googlesyndication.com/*',
    '*://*.googleadservices.com/*',
    '*://*.adservice.google.com/*',
    '*://*.adnxs.com/*',
    '*://*.criteo.com/*',
    '*://*.criteo.net/*',
    '*://*.taboola.com/*',
    '*://*.outbrain.com/*',
    '*://*.pubmatic.com/*',
    '*://*.rubiconproject.com/*',
    '*://*.openx.net/*',
    '*://*.adform.net/*',
    '*://*.casalemedia.com/*',
    '*://*.smartadserver.com/*',
    '*://*.amazon-adsystem.com/*',
    '*://*.adsrvr.org/*',
    '*://*.media.net/*',
    '*://*.mgid.com/*',
    '*://*.revcontent.com/*',
    '*://*.popads.net/*',
    '*://*.propellerads.com/*',
    '*://*.zemanta.com/*',
    '*://*.yieldmo.com/*',
    '*://*.sharethrough.com/*',
    '*://*.teads.tv/*',
    '*://*.3lift.com/*',
    '*://*.lijit.com/*',
    '*://*.bidswitch.net/*',
  ],
  analytics: [
    '*://*.google-analytics.com/*',
    '*://*.googletagmanager.com/*',
    '*://*.analytics.google.com/*',
    '*://*.hotjar.com/*',
    '*://*.hotjar.io/*',
    '*://*.mixpanel.com/*',
    '*://*.segment.io/*',
    '*://*.segment.com/*',
    '*://*.amplitude.com/*',
    '*://*.clarity.ms/*',
    '*://*.scorecardresearch.com/*',
    '*://*.quantserve.com/*',
    '*://*.fullstory.com/*',
    '*://*.mouseflow.com/*',
    '*://*.crazyegg.com/*',
    '*://*.luckyorange.com/*',
    '*://*.heapanalytics.com/*',
    '*://*.chartbeat.com/*',
    '*://*.chartbeat.net/*',
    '*://*.kissmetrics.com/*',
    '*://*.omtrdc.net/*',
    '*://*.demdex.net/*',
    '*://*.newrelic.com/*',
    '*://*.nr-data.net/*',
    '*://*.matomo.cloud/*',
    '*://*.plausible.io/api/event*',
  ],
  socialTrackers: [
    '*://*.facebook.net/*',
    '*://connect.facebook.net/*',
    '*://*.facebook.com/tr*',
    '*://*.pixel.facebook.com/*',
    '*://*.ads-twitter.com/*',
    '*://analytics.twitter.com/*',
    '*://static.ads-twitter.com/*',
    '*://analytics.tiktok.com/*',
    '*://*.tiktokw.us/*',
    '*://px.ads.linkedin.com/*',
    '*://snap.licdn.com/*',
    '*://ct.pinterest.com/*',
    '*://tr.snapchat.com/*',
    '*://*.redditstatic.com/ads/*',
  ],
  fingerprinting: [
    '*://*.fpjs.io/*',
    '*://*.fpnpmcdn.net/*',
    '*://*.fingerprintjs.com/*',
    '*://*.iovation.com/*',
    '*://*.threatmetrix.com/*',
    '*://*.perimeterx.net/*',
    '*://*.kaptcha.com/*',
    '*://*.bluekai.com/*',
    '*://*.krxd.net/*',
    '*://*.rlcdn.com/*',
    '*://*.tapad.com/*',
  ],
  telemetry: [
    '*://*.sentry.io/*',
    '*://*.bugsnag.com/*',
    '*://*.datadoghq.com/*',
    '*://*.browser-intake-datadoghq.com/*',
    '*://*.logrocket.io/*',
    '*://*.lr-ingest.io/*',
    '*://*.rollbar.com/*',
    '*://*.app-measurement.com/*',
    '*://*.branch.io/*',
    '*://*.adjust.com/*',
    '*://*.appsflyer.com/*',
  ],
};

export const ALL_CLEAN_INTERNET_BLOCK_PATTERNS: readonly string[] = [
  ...CLEAN_INTERNET_RULES.ads,
  ...CLEAN_INTERNET_RULES.analytics,
  ...CLEAN_INTERNET_RULES.socialTrackers,
  ...CLEAN_INTERNET_RULES.fingerprinting,
  ...CLEAN_INTERNET_RULES.telemetry,
];

/** Parâmetros de rastreamento removidos automaticamente das URLs no modo Internet Limpa. */
const TRACKING_QUERY_EXACT = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'yclid',
  'twclid',
  'ttclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'hsctatracking',
  'mkt_tok',
  'vero_id',
  'vero_conv',
  'oly_anon_id',
  'oly_enc_id',
  'rb_clickid',
  's_cid',
  'ref_src',
  'ref_url',
  'spm',
  'si',
]);

const TRACKING_QUERY_PREFIXES = ['utm_', 'ga_', 'pk_', 'mtm_', 'hsa_'];

export function stripTrackingParams(rawUrl: string): {
  readonly cleanUrl: string;
  readonly removedParams: readonly string[];
} {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { cleanUrl: rawUrl, removedParams: [] };
    }
    const removed: string[] = [];
    for (const key of Array.from(parsed.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (
        TRACKING_QUERY_EXACT.has(lower) ||
        TRACKING_QUERY_PREFIXES.some((prefix) => lower.startsWith(prefix))
      ) {
        parsed.searchParams.delete(key);
        removed.push(key);
      }
    }
    return {
      cleanUrl: removed.length > 0 ? parsed.toString() : rawUrl,
      removedParams: removed,
    };
  } catch {
    return { cleanUrl: rawUrl, removedParams: [] };
  }
}

export function extractNormalizedHost(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.hostname.toLowerCase().replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}

export function isHostAllowlisted(rawUrl: string, allowlistedDomains: readonly string[]): boolean {
  if (allowlistedDomains.length === 0) return false;
  const host = extractNormalizedHost(rawUrl);
  if (!host) return false;
  return allowlistedDomains.some((dom) => {
    const clean = dom.toLowerCase().replace(/^www\./, '');
    return host === clean || host.endsWith(`.${clean}`);
  });
}

/**
 * Gera o script JavaScript injetado via CDP `Page.addScriptToEvaluateOnNewDocument`
 * para endurecimento Anti-Fingerprint + proteção contra vazamento de IP via WebRTC.
 * O ruído de Canvas é determinístico a partir de `identityNonce` e gira em cada "Nova Identidade".
 */
export function buildAntiFingerprintScript(
  identityNonce: string,
  options: { readonly blockSendBeacon?: boolean } = {},
): string {
  const safeSeed = String(identityNonce || 'adao0000').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'adao0000';
  const blockBeacon = options.blockSendBeacon !== false;

  return `(() => {
    if (window.__ADAO_CLEAN_INTERNET_APPLIED__) return;
    window.__ADAO_CLEAN_INTERNET_APPLIED__ = true;

    const seedStr = ${JSON.stringify(safeSeed)};
    let seed = 2166136261;
    for (let i = 0; i < seedStr.length; i++) {
      seed ^= seedStr.charCodeAt(i);
      seed = Math.imul(seed, 16777619);
    }
    const noiseDelta = ((seed >>> 0) % 3) - 1; // -1, 0 ou +1 (imperceptível ao olho, quebra hash exato de canvas)

    // 1. Ocultar sinal de automação e padronizar sinais de hardware
    const defineSafe = (obj, prop, getter) => {
      try {
        Object.defineProperty(obj, prop, { get: getter, configurable: true });
      } catch {}
    };
    defineSafe(Navigator.prototype, 'webdriver', () => false);
    defineSafe(Navigator.prototype, 'hardwareConcurrency', () => 4);
    defineSafe(Navigator.prototype, 'deviceMemory', () => 8);
    defineSafe(Navigator.prototype, 'doNotTrack', () => '1');
    defineSafe(Navigator.prototype, 'globalPrivacyControl', () => true);

    // 2. Remover API de bateria (vetor clássico de fingerprinting)
    try {
      if ('getBattery' in Navigator.prototype) {
        Object.defineProperty(Navigator.prototype, 'getBattery', { value: undefined, configurable: true });
      }
    } catch {}

    // 3. Proteção contra vazamento de IP local via WebRTC
    const blockWebRtc = (name) => {
      try {
        if (name in window) {
          const BlockedRTC = function BlockedRTCPeerConnection() {
            throw new DOMException('WebRTC bloqueado pela politica Internet Limpa do Adao.', 'NotAllowedError');
          };
          Object.defineProperty(window, name, { value: BlockedRTC, configurable: true, writable: false });
        }
      } catch {}
    };
    blockWebRtc('RTCPeerConnection');
    blockWebRtc('webkitRTCPeerConnection');
    blockWebRtc('mozRTCPeerConnection');

    // 4. Ruído determinístico por sessão em Canvas 2D (gira com Nova Identidade)
    try {
      const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
      CanvasRenderingContext2D.prototype.getImageData = function patchedGetImageData(x, y, w, h) {
        const imgData = origGetImageData.call(this, x, y, w, h);
        if (imgData && imgData.data && imgData.data.length >= 4 && noiseDelta !== 0) {
          const v = imgData.data[0];
          imgData.data[0] = Math.max(0, Math.min(255, v + noiseDelta));
        }
        return imgData;
      };
      const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function patchedToDataURL(...args) {
        try {
          const ctx = this.getContext('2d');
          if (ctx && this.width > 0 && this.height > 0 && noiseDelta !== 0) {
            const px = origGetImageData.call(ctx, 0, 0, 1, 1);
            px.data[0] = Math.max(0, Math.min(255, px.data[0] + noiseDelta));
            ctx.putImageData(px, 0, 0);
          }
        } catch {}
        return origToDataURL.apply(this, args);
      };
    } catch {}

    // 5. Mascarar vendor/renderer WebGL para perfil genérico
    const maskWebGl = (proto) => {
      if (!proto || typeof proto.getParameter !== 'function') return;
      const origGetParam = proto.getParameter;
      proto.getParameter = function patchedGetParameter(param) {
        if (param === 37445) return 'Adao Privacy Graphics';
        if (param === 37446) return 'ANGLE (Generic WebGL Privacy Renderer)';
        return origGetParam.call(this, param);
      };
    };
    try {
      if (typeof WebGLRenderingContext !== 'undefined') maskWebGl(WebGLRenderingContext.prototype);
      if (typeof WebGL2RenderingContext !== 'undefined') maskWebGl(WebGL2RenderingContext.prototype);
    } catch {}

    // 6. Bloquear navigator.sendBeacon quando modo bloqueador ativo (evita ping silencioso ao sair da página)
    if (${blockBeacon ? 'true' : 'false'}) {
      try {
        Navigator.prototype.sendBeacon = () => false;
      } catch {}
    }
  })();`;
}
