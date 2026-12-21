/**
 * Cyberdeck OS Native App: Monitor Climático (Open-Meteo + Colored ASCII Icons)
 * Emits `weather:updated` events on `window.CyberdeckOS.bus` so EcoSim Terrário Vivo
 * reacts in real time to rain, temperature, and day/night conditions.
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});
  const STORAGE_CITY_KEY = 'cyberdeck_weather_city_v1';

  let currentWeather = null;
  let rootEl = null;

  function renderColoredAscii(preEl, rows) {
    if (!preEl) return;
    preEl.innerHTML = '';
    for (const row of rows || []) {
      const line = document.createElement('div');
      for (const seg of row) {
        const sp = document.createElement('span');
        if (seg.fg) sp.style.color = seg.fg;
        sp.textContent = seg.text;
        line.appendChild(sp);
      }
      preEl.appendChild(line);
    }
  }

  function updateTaskbarPill(weather) {
    const pill = document.getElementById('tb-weather-pill');
    if (!pill || !weather) return;
    const icon = weather.isRaining
      ? '🌧'
      : weather.condition === 'snow'
        ? '❄'
        : weather.condition === 'storm'
          ? '⛈'
          : weather.isDay
            ? '☀'
            : '☾';
    pill.textContent = `${icon} ${Math.round(weather.temperatureC)}°C`;
    pill.title = `${weather.city} — ${weather.label} (${weather.temperatureC}°C, chuva ${weather.precipitationMm}mm) · Clique para abrir Monitor Climático`;
  }

  function applyWeather(weather, errorMsg) {
    if (weather) {
      currentWeather = weather;
      OS.currentWeather = weather;
      OS.bus?.emit('weather:updated', weather);
      updateTaskbarPill(weather);
    }
    if (!rootEl) return;

    const errEl = rootEl.querySelector('#weather-error');
    if (errEl) {
      if (errorMsg) {
        errEl.textContent = errorMsg;
        errEl.classList.remove('is-hidden');
      } else {
        errEl.classList.add('is-hidden');
      }
    }

    if (!weather) return;
    renderColoredAscii(rootEl.querySelector('#weather-ascii-pre'), weather.asciiIcon);
    rootEl.querySelector('#weather-city').textContent =
      weather.country && weather.country !== 'SIM'
        ? `${weather.city}, ${weather.country}`
        : weather.city;
    rootEl.querySelector('#weather-temp').textContent = `${weather.temperatureC.toFixed(1)}°C`;
    rootEl.querySelector('#weather-cond').textContent = `${weather.label} · ${weather.isDay ? 'Dia' : 'Noite'}`;
    rootEl.querySelector('#weather-src').textContent =
      weather.source === 'open-meteo'
        ? `OPEN-METEO LIVE · EVENTO EMITIDO NO BUS`
        : `MODO SIMULAÇÃO · EVENTO EMITIDO NO BUS`;

    rootEl.querySelector('#w-apparent').textContent = `${weather.apparentTemperatureC.toFixed(1)}°C`;
    rootEl.querySelector('#w-humidity').textContent = `${weather.humidity}%`;
    rootEl.querySelector('#w-precip').textContent = `${weather.precipitationMm} mm`;
    rootEl.querySelector('#w-wind').textContent = `${weather.windKmh} km/h`;
  }

  async function fetchWeatherByCity(city) {
    const clean = (city || '').trim() || 'Sao Paulo';
    try {
      localStorage.setItem(STORAGE_CITY_KEY, clean);
    } catch {}

    try {
      const res = await fetch(`/api/weather?city=${encodeURIComponent(clean)}`);
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      applyWeather(data.weather, null);
      return;
    } catch (err) {
      // Graceful fallback to preset if network is unavailable
      if (!currentWeather) {
        await fetchPreset('rain', `Open-Meteo indisponível (${err.message}). Exibindo simulação climática.`);
      } else {
        applyWeather(currentWeather, err.message);
      }
    }
  }

  async function fetchPreset(presetId, notice) {
    try {
      const res = await fetch(`/api/weather?preset=${encodeURIComponent(presetId)}`);
      const data = await res.json();
      if (res.ok && data.ok && data.weather) {
        applyWeather(data.weather, notice || null);
      }
    } catch {}
  }

  function mountWeatherWindow(container) {
    let savedCity = 'Sao Paulo';
    try {
      savedCity = localStorage.getItem(STORAGE_CITY_KEY) || 'Sao Paulo';
    } catch {}

    container.innerHTML = `
      <div class="weather-app">
        <form class="weather-search" id="weather-search-form">
          <input type="text" id="weather-city-input" value="${savedCity.replace(/"/g, '&quot;')}" placeholder="Cidade ou lat,lon (ex.: Curitiba, Tokyo, -23.55,-46.63)" />
          <button type="submit" class="btn btn--sm btn--primary">Buscar</button>
          <button type="button" class="btn btn--sm" id="weather-btn-refresh" title="Atualizar clima">↻</button>
        </form>

        <div class="weather-error is-hidden" id="weather-error" role="status"></div>

        <div class="weather-hero">
          <div class="weather-ascii-box">
            <pre class="weather-ascii-pre" id="weather-ascii-pre">carregando...</pre>
          </div>
          <div class="weather-summary">
            <div class="weather-summary__city" id="weather-city">Consultando Open-Meteo...</div>
            <div class="weather-summary__temp" id="weather-temp">--°C</div>
            <div class="weather-summary__cond" id="weather-cond">—</div>
            <div class="weather-summary__src mono" id="weather-src">OPEN-METEO (SEM API KEY)</div>
          </div>
        </div>

        <div class="weather-metrics">
          <div class="weather-metric"><span>Sensação</span><strong id="w-apparent">--</strong></div>
          <div class="weather-metric"><span>Umidade</span><strong id="w-humidity">--</strong></div>
          <div class="weather-metric"><span>Chuva</span><strong id="w-precip">--</strong></div>
          <div class="weather-metric"><span>Vento</span><strong id="w-wind">--</strong></div>
        </div>

        <div class="weather-sim-section">
          <div class="weather-sim-section__head mono">
            <span>EMITIR CLIMA NO BARRAMENTO (TESTAR TERRÁRIO VIVO)</span>
          </div>
          <div class="weather-sim-btns">
            <button type="button" class="btn btn--sm" data-w-preset="sunny">☀ Sol 31°C</button>
            <button type="button" class="btn btn--sm btn--pqc" data-w-preset="rain">🌧 Chuva 20°C</button>
            <button type="button" class="btn btn--sm btn--danger" data-w-preset="storm">⛈ Tempestade</button>
            <button type="button" class="btn btn--sm" data-w-preset="cold">❄ Frio 4°C</button>
            <button type="button" class="btn btn--sm" data-w-preset="night">☾ Noite 22°C</button>
          </div>
        </div>

        <div class="modal-actions">
          <button type="button" class="btn btn--sm btn--primary" id="weather-open-ecosim">Abrir EcoSim (Terrário Vivo) →</button>
        </div>
      </div>
    `;

    rootEl = container;

    container.querySelector('#weather-search-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const q = container.querySelector('#weather-city-input')?.value || '';
      void fetchWeatherByCity(q);
    });

    container.querySelector('#weather-btn-refresh')?.addEventListener('click', () => {
      const q = container.querySelector('#weather-city-input')?.value || 'Sao Paulo';
      void fetchWeatherByCity(q);
    });

    container.querySelectorAll('[data-w-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void fetchPreset(btn.dataset.wPreset);
      });
    });

    container.querySelector('#weather-open-ecosim')?.addEventListener('click', () => {
      OS.desktop?.launchAppById('ecosim');
    });

    if (currentWeather) {
      applyWeather(currentWeather, null);
    } else {
      void fetchWeatherByCity(savedCity);
    }
  }

  function openWeatherApp() {
    OS.wm?.openCustomWindow({
      id: 'weather',
      title: 'Clima // Monitor Open-Meteo',
      shortTitle: 'Clima',
      icon: '☀',
      tag: 'OPEN-METEO',
      accent: '#05AFF2',
      width: 530,
      height: 500,
      persistent: true,
      mount: mountWeatherWindow,
    });
  }

  function injectTaskbarWeatherPill() {
    const rightBar = document.querySelector('.os-taskbar__right');
    const clock = rightBar?.querySelector('.tb-clock');
    if (!rightBar || document.getElementById('tb-weather-pill')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tb-pill tb-pill--hide-sm';
    btn.id = 'tb-weather-pill';
    btn.textContent = '☀ --°C';
    btn.title = 'Abrir Monitor Climático (Open-Meteo)';
    btn.addEventListener('click', openWeatherApp);
    if (clock) rightBar.insertBefore(btn, clock);
    else rightBar.appendChild(btn);
  }

  function init() {
    OS.registerNativeApp?.('weather', openWeatherApp);
    injectTaskbarWeatherPill();

    // Background initial weather check so Terrário Vivo & taskbar start synchronized
    let savedCity = 'Sao Paulo';
    try {
      savedCity = localStorage.getItem(STORAGE_CITY_KEY) || 'Sao Paulo';
    } catch {}
    void fetchWeatherByCity(savedCity);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
