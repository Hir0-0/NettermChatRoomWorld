/**
 * REA Provider: Open-Meteo Weather Monitor (Zero API Key required).
 * Fetches live weather + geocoding from Open-Meteo, maps WMO weather codes
 * into colored ASCII icons aligned with the ヒロ // HIRO palette, and emits
 * structured climate snapshots for the Cyberdeck OS bus and EcoSim Terrarium.
 */

import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import type { ColoredAsciiSpan } from '../../domain/types.js';

export type WeatherConditionKind =
  | 'clear'
  | 'partly_cloudy'
  | 'cloudy'
  | 'fog'
  | 'rain'
  | 'storm'
  | 'snow';

export interface WeatherSnapshot {
  readonly city: string;
  readonly country: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly temperatureC: number;
  readonly apparentTemperatureC: number;
  readonly humidity: number;
  readonly windKmh: number;
  readonly precipitationMm: number;
  readonly cloudCover: number;
  readonly weatherCode: number;
  readonly isDay: boolean;
  readonly isRaining: boolean;
  readonly condition: WeatherConditionKind;
  readonly label: string;
  readonly asciiIcon: readonly (readonly ColoredAsciiSpan[])[];
  readonly plainIcon: string;
  readonly source: 'open-meteo' | 'simulated';
  readonly updatedAt: string;
}

export interface WeatherFetchFn {
  (url: string, init?: RequestInit): Promise<{
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
  }>;
}

export function classifyWmoCode(code: number): {
  condition: WeatherConditionKind;
  label: string;
  isRaining: boolean;
} {
  if (code === 0) return { condition: 'clear', label: 'Céu Limpo', isRaining: false };
  if (code === 1 || code === 2) {
    return { condition: 'partly_cloudy', label: 'Parcialmente Nublado', isRaining: false };
  }
  if (code === 3) return { condition: 'cloudy', label: 'Nublado', isRaining: false };
  if (code === 45 || code === 48) return { condition: 'fog', label: 'Neblina', isRaining: false };
  if (
    (code >= 51 && code <= 67) ||
    (code >= 80 && code <= 82)
  ) {
    return { condition: 'rain', label: 'Chuva', isRaining: true };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { condition: 'snow', label: 'Neve / Frio Intenso', isRaining: false };
  }
  if (code >= 95 && code <= 99) {
    return { condition: 'storm', label: 'Tempestade', isRaining: true };
  }
  return { condition: 'partly_cloudy', label: 'Clima Variável', isRaining: false };
}

export function buildColoredWeatherAscii(
  condition: WeatherConditionKind,
  isDay: boolean,
): { readonly rows: readonly (readonly ColoredAsciiSpan[])[]; readonly plain: string } {
  const s = (fg: string, text: string): ColoredAsciiSpan => ({ fg, text });
  let rows: ColoredAsciiSpan[][];

  switch (condition) {
    case 'clear':
      rows = isDay
        ? [
            [s('#F2A03D', '    \\  |  /    ')],
            [s('#F2A03D', '     .-*-.     ')],
            [s('#F2A03D', ' -- ( '), s('#F2E8D5', '@@@'), s('#F2A03D', ' ) -- ')],
            [s('#F2A03D', '     `-*-`     ')],
            [s('#F2A03D', '    /  |  \\    ')],
          ]
        : [
            [s('#05AFF2', '     _.._   *  ')],
            [s('#F2E8D5', '   .\' .-\'`     ')],
            [s('#F2E8D5', '  /  /      '), s('#54D930', '+')],
            [s('#F2E8D5', '  \\  \\._       ')],
            [s('#05AFF2', '   \'.__.\'`  *  ')],
          ];
      break;

    case 'partly_cloudy':
      rows = [
        [s('#F2A03D', '   \\  /        ')],
        [s('#F2A03D', ' _ /""'), s('#F2E8D5', '.-.      ')],
        [s('#F2A03D', '   \\_'), s('#F2E8D5', '(   ).    ')],
        [s('#F2E8D5', '    (___(__)   ')],
        [s('#8fce7f', '   ~~~~~~~~~~  ')],
      ];
      break;

    case 'cloudy':
      rows = [
        [s('#8fce7f', '               ')],
        [s('#F2E8D5', '     .--.      ')],
        [s('#F2E8D5', '  .-(    ).    ')],
        [s('#8fce7f', ' (___.__)__)   ')],
        [s('#4a6b48', '  ==========   ')],
      ];
      break;

    case 'fog':
      rows = [
        [s('#8fce7f', ' _ - _ - _ - _ ')],
        [s('#F2E8D5', '  - _ - _ - _  ')],
        [s('#04B2D9', ' _ - _ - _ - _ ')],
        [s('#8fce7f', '  - _ - _ - _  ')],
        [s('#4a6b48', ' _ - _ - _ - _ ')],
      ];
      break;

    case 'rain':
      rows = [
        [s('#F2E8D5', '     .--.      ')],
        [s('#F2E8D5', '  .-(    ).    ')],
        [s('#8fce7f', ' (___.__)__)   ')],
        [s('#05AFF2', '  / / / / /    ')],
        [s('#04B2D9', ' / / / / /     ')],
      ];
      break;

    case 'storm':
      rows = [
        [s('#F2E8D5', '     .--.      ')],
        [s('#8fce7f', '  .-(    ).    ')],
        [s('#8fce7f', ' (___.__)__)   ')],
        [s('#05AFF2', '  / '), s('#F2A03D', '/_'), s('#05AFF2', ' / '), s('#F25430', '⚡'), s('#05AFF2', ' /   ')],
        [s('#04B2D9', ' /  '), s('#F2A03D', '/'), s('#04B2D9', '  /  /    ')],
      ];
      break;

    case 'snow':
      rows = [
        [s('#F2E8D5', '     .--.      ')],
        [s('#F2E8D5', '  .-(    ).    ')],
        [s('#05AFF2', ' (___.__)__)   ')],
        [s('#F2E8D5', '  *  *  *  *   ')],
        [s('#05AFF2', '   *  *  *     ')],
      ];
      break;
  }

  const plain = rows.map((r) => r.map((seg) => seg.text).join('')).join('\n');
  return { rows, plain };
}

export class OpenMeteoProvider {
  private readonly fetchImpl: WeatherFetchFn;
  private readonly timeoutMs: number;

  constructor(options?: { fetchImpl?: WeatherFetchFn; timeoutMs?: number }) {
    this.fetchImpl = options?.fetchImpl ?? ((url, init) => fetch(url, init));
    this.timeoutMs = options?.timeoutMs ?? 8000;
  }

  /** Built-in climate simulation presets so Terrário Vivo can be tested offline or on-demand */
  getSimulationPreset(
    presetId: 'sunny' | 'rain' | 'storm' | 'cold' | 'night',
  ): WeatherSnapshot {
    const map: Record<
      'sunny' | 'rain' | 'storm' | 'cold' | 'night',
      {
        city: string;
        temp: number;
        hum: number;
        wind: number;
        precip: number;
        cloud: number;
        code: number;
        isDay: boolean;
      }
    > = {
      sunny: {
        city: 'Simulação · Sol Quente',
        temp: 31,
        hum: 42,
        wind: 11,
        precip: 0,
        cloud: 10,
        code: 0,
        isDay: true,
      },
      rain: {
        city: 'Simulação · Chuva Fina',
        temp: 20,
        hum: 88,
        wind: 16,
        precip: 4.2,
        cloud: 85,
        code: 61,
        isDay: true,
      },
      storm: {
        city: 'Simulação · Tempestade',
        temp: 18,
        hum: 95,
        wind: 38,
        precip: 14.5,
        cloud: 100,
        code: 95,
        isDay: false,
      },
      cold: {
        city: 'Simulação · Frio / Geada',
        temp: 4,
        hum: 74,
        wind: 14,
        precip: 0.4,
        cloud: 70,
        code: 71,
        isDay: true,
      },
      night: {
        city: 'Simulação · Noite Serena',
        temp: 22,
        hum: 64,
        wind: 8,
        precip: 0,
        cloud: 15,
        code: 0,
        isDay: false,
      },
    };

    const p = map[presetId];
    const classified = classifyWmoCode(p.code);
    const ascii = buildColoredWeatherAscii(classified.condition, p.isDay);

    return {
      city: p.city,
      country: 'SIM',
      latitude: -23.55,
      longitude: -46.63,
      temperatureC: p.temp,
      apparentTemperatureC: p.temp,
      humidity: p.hum,
      windKmh: p.wind,
      precipitationMm: p.precip,
      cloudCover: p.cloud,
      weatherCode: p.code,
      isDay: p.isDay,
      isRaining: classified.isRaining || p.precip > 0.1,
      condition: classified.condition,
      label: classified.label,
      asciiIcon: ascii.rows,
      plainIcon: ascii.plain,
      source: 'simulated',
      updatedAt: new Date().toISOString(),
    };
  }

  async fetchByCity(cityQuery: string): Promise<Result<WeatherSnapshot, DomainError>> {
    const clean = cityQuery.trim();
    if (!clean) {
      return err(domainError('VALIDATION_ERROR', 'Informe uma cidade ou coordenadas (lat,lon).'));
    }

    // Support direct "lat,lon" input (e.g. "-23.55,-46.63")
    const coordMatch = clean.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      const lat = Number.parseFloat(coordMatch[1]!);
      const lon = Number.parseFloat(coordMatch[2]!);
      return this.fetchByCoords(lat, lon, `${lat.toFixed(2)}, ${lon.toFixed(2)}`, 'GEO');
    }

    try {
      const geoUrl =
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(clean)}` +
        '&count=1&language=pt&format=json';
      const geoRes = await this.fetchWithTimeout(geoUrl);
      if (!geoRes.ok) {
        return err(
          domainError(
            'TRANSPORT_CONNECT_FAILED',
            `Open-Meteo geocoding falhou (HTTP ${geoRes.status})`,
          ),
        );
      }
      const geoJson = (await geoRes.json()) as {
        results?: Array<{
          name: string;
          country_code?: string;
          country?: string;
          latitude: number;
          longitude: number;
        }>;
      };
      const hit = geoJson.results?.[0];
      if (!hit) {
        return err(
          domainError('VALIDATION_ERROR', `Cidade "${clean}" nao encontrada no Open-Meteo.`),
        );
      }
      return this.fetchByCoords(
        hit.latitude,
        hit.longitude,
        hit.name,
        hit.country_code ?? hit.country ?? '',
      );
    } catch (cause) {
      return err(
        domainError(
          'TRANSPORT_CONNECT_FAILED',
          `Nao foi possivel consultar Open-Meteo para "${clean}". Use um preset de simulacao se estiver offline.`,
          cause,
        ),
      );
    }
  }

  async fetchByCoords(
    latitude: number,
    longitude: number,
    cityLabel = 'Local',
    country = '',
  ): Promise<Result<WeatherSnapshot, DomainError>> {
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return err(domainError('VALIDATION_ERROR', 'Coordenadas geograficas invalidas.'));
    }

    try {
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
        '&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,weather_code,wind_speed_10m,cloud_cover&timezone=auto';
      const res = await this.fetchWithTimeout(url);
      if (!res.ok) {
        return err(
          domainError('TRANSPORT_CONNECT_FAILED', `Open-Meteo forecast falhou (HTTP ${res.status})`),
        );
      }

      const data = (await res.json()) as {
        current?: {
          temperature_2m?: number;
          relative_humidity_2m?: number;
          apparent_temperature?: number;
          is_day?: number;
          precipitation?: number;
          rain?: number;
          weather_code?: number;
          wind_speed_10m?: number;
          cloud_cover?: number;
        };
      };

      const cur = data.current;
      if (!cur) {
        return err(domainError('PROTOCOL_INVALID_FRAME', 'Resposta Open-Meteo sem bloco current.'));
      }

      const weatherCode = typeof cur.weather_code === 'number' ? cur.weather_code : 0;
      const precipitationMm =
        typeof cur.precipitation === 'number'
          ? cur.precipitation
          : typeof cur.rain === 'number'
            ? cur.rain
            : 0;
      const isDay = cur.is_day !== 0;
      const classified = classifyWmoCode(weatherCode);
      const isRaining = classified.isRaining || precipitationMm > 0.1;
      const ascii = buildColoredWeatherAscii(classified.condition, isDay);

      return ok({
        city: cityLabel,
        country,
        latitude,
        longitude,
        temperatureC: Number((cur.temperature_2m ?? 22).toFixed(1)),
        apparentTemperatureC: Number((cur.apparent_temperature ?? cur.temperature_2m ?? 22).toFixed(1)),
        humidity: Math.round(cur.relative_humidity_2m ?? 55),
        windKmh: Number((cur.wind_speed_10m ?? 0).toFixed(1)),
        precipitationMm: Number(precipitationMm.toFixed(2)),
        cloudCover: Math.round(cur.cloud_cover ?? 0),
        weatherCode,
        isDay,
        isRaining,
        condition: classified.condition,
        label: classified.label,
        asciiIcon: ascii.rows,
        plainIcon: ascii.plain,
        source: 'open-meteo',
        updatedAt: new Date().toISOString(),
      });
    } catch (cause) {
      return err(
        domainError(
          'TRANSPORT_CONNECT_FAILED',
          'Falha de rede ao consultar Open-Meteo. Voce pode testar os modos de simulacao climatica.',
          cause,
        ),
      );
    }
  }

  private async fetchWithTimeout(url: string): Promise<{
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
  }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }
}
