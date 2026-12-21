import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebUiRuntime } from '../src/composition/runtime.js';
import { CELL, EcoSimEngine } from '../src/providers/ecosim/ecosim-engine.js';
import {
  OpenMeteoProvider,
  buildColoredWeatherAscii,
  classifyWmoCode,
  type WeatherFetchFn,
} from '../src/providers/weather/open-meteo-provider.js';

describe('OpenMeteoProvider (Stage 2 Weather Monitor)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('classifies WMO weather codes and generates colored ASCII weather icons', () => {
    expect(classifyWmoCode(0)).toEqual({
      condition: 'clear',
      label: 'Céu Limpo',
      isRaining: false,
    });
    expect(classifyWmoCode(63).isRaining).toBe(true);
    expect(classifyWmoCode(95).condition).toBe('storm');

    const rainIcon = buildColoredWeatherAscii('rain', true);
    expect(rainIcon.rows.length).toBeGreaterThanOrEqual(4);
    expect(rainIcon.rows.some((r) => r.some((s) => s.fg === '#05AFF2'))).toBe(true);
    expect(rainIcon.plain).toContain('/');
  });

  it('fetches geocoding + forecast from Open-Meteo and exposes GET /api/weather', async () => {
    const mockFetch: WeatherFetchFn = async (url) => {
      if (url.includes('geocoding-api.open-meteo.com')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [{ name: 'Curitiba', country_code: 'BR', latitude: -25.43, longitude: -49.27 }],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          current: {
            temperature_2m: 19.4,
            apparent_temperature: 18.8,
            relative_humidity_2m: 86,
            is_day: 1,
            precipitation: 3.5,
            weather_code: 61,
            wind_speed_10m: 14.2,
            cloud_cover: 92,
          },
        }),
      };
    };

    const provider = new OpenMeteoProvider({ fetchImpl: mockFetch });
    const res = await provider.fetchByCity('Curitiba');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.city).toBe('Curitiba');
    expect(res.value.temperatureC).toBe(19.4);
    expect(res.value.isRaining).toBe(true);
    expect(res.value.condition).toBe('rain');

    // Test REST route integration via HttpUiServer
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberdeck-weather-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps.json'),
      weatherProvider: provider,
    });
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    const apiRes = await fetch(`${addr.url}/api/weather?city=Curitiba`);
    const apiJson = (await apiRes.json()) as {
      ok: boolean;
      weather: { city: string; isRaining: boolean; temperatureC: number };
    };
    expect(apiRes.status).toBe(200);
    expect(apiJson.ok).toBe(true);
    expect(apiJson.weather.city).toBe('Curitiba');
    expect(apiJson.weather.isRaining).toBe(true);

    const presetRes = await fetch(`${addr.url}/api/weather?preset=storm`);
    const presetJson = (await presetRes.json()) as {
      ok: boolean;
      weather: { condition: string; isRaining: boolean; source: string };
    };
    expect(presetRes.status).toBe(200);
    expect(presetJson.weather.condition).toBe('storm');
    expect(presetJson.weather.isRaining).toBe(true);
    expect(presetJson.weather.source).toBe('simulated');
  });
});

describe('EcoSimEngine (Stage 2 Terrário Vivo, Game of Life, Falling Sand)', () => {
  it('reacts to rain events in Terrário Vivo by spawning water and hydrating soil', () => {
    const engine = new EcoSimEngine({ width: 40, height: 24, mode: 'terrarium', seed: 12345 });
    engine.clear();
    // Create a dry soil floor
    for (let x = 0; x < 40; x++) {
      engine.setCell(x, 22, CELL.SOIL);
      engine.setCell(x, 23, CELL.STONE);
    }

    engine.applyClimate({ isRaining: true, precipitationMm: 8, temperatureC: 21, isDay: true });
    for (let t = 0; t < 40; t++) {
      engine.step();
    }

    let wetCount = 0;
    for (let x = 0; x < 40; x++) {
      if (engine.getCell(x, 22) === CELL.WET_SOIL) wetCount += 1;
    }
    const stats = engine.getStats();
    expect(stats.waterCells + wetCount).toBeGreaterThan(0);
    expect(wetCount).toBeGreaterThan(0);
  });

  it('implements exact Conway Game of Life B3/S23 Blinker oscillation', () => {
    const engine = new EcoSimEngine({ width: 20, height: 20, mode: 'life', seed: 1 });
    engine.clear();
    // Horizontal blinker at y=10, x=9..11
    engine.setCell(9, 10, CELL.LIFE_ALIVE);
    engine.setCell(10, 10, CELL.LIFE_ALIVE);
    engine.setCell(11, 10, CELL.LIFE_ALIVE);

    engine.step();
    // Becomes vertical at x=10, y=9..11
    expect(engine.getCell(10, 9)).toBe(CELL.LIFE_ALIVE);
    expect(engine.getCell(10, 10)).toBe(CELL.LIFE_ALIVE);
    expect(engine.getCell(10, 11)).toBe(CELL.LIFE_ALIVE);
    expect(engine.getCell(9, 10)).toBe(CELL.EMPTY);

    engine.step();
    // Returns to horizontal
    expect(engine.getCell(9, 10)).toBe(CELL.LIFE_ALIVE);
    expect(engine.getCell(10, 10)).toBe(CELL.LIFE_ALIVE);
    expect(engine.getCell(11, 10)).toBe(CELL.LIFE_ALIVE);
  });

  it('simulates Falling Sand gravity and water extinguishing fire into steam', () => {
    const engine = new EcoSimEngine({ width: 24, height: 20, mode: 'sand', seed: 99 });
    engine.clear();
    engine.paint(5, 2, CELL.SAND, 0);
    engine.setCell(12, 10, CELL.WATER);
    engine.setCell(12, 11, CELL.FIRE);

    engine.step();
    // Sand dropped from y=2 to y=3
    expect(engine.getCell(5, 2)).toBe(CELL.EMPTY);
    expect(engine.getCell(5, 3)).toBe(CELL.SAND);

    // Adjacent water + fire turned into steam
    expect(engine.getCell(12, 10)).toBe(CELL.STEAM);
    expect(engine.getCell(12, 11)).toBe(CELL.STEAM);
  });
});
