import { invoke } from "@tauri-apps/api/core";
import { createContext, useEffect, useState } from "react";
import { bodyOf, type City, currentProject, useStore } from "./store";

const DAY = 86400000;
const rad = (degrees: number) => (degrees * Math.PI) / 180;

/**
 * How far the moon is from the sun, in degrees: 0 is new, 90 first quarter, 180 full.
 * The largest terms of the usual series (Meeus), good to a fraction of a degree.
 */
export function elongation(date: Date): number {
  const d = date.getTime() / DAY - 10957.5; // days since noon of January 1st, 2000
  const D = rad(297.8502 + 12.19074912 * d);
  const M = rad(357.5291 + 0.98560028 * d); // sun
  const m = rad(134.9634 + 13.06499295 * d); // moon
  const F = rad(93.2721 + 13.22935024 * d);
  const moon = 6.289 * Math.sin(m) + 1.274 * Math.sin(2 * D - m) + 0.658 * Math.sin(2 * D) + 0.214 * Math.sin(2 * m) - 0.186 * Math.sin(M) - 0.114 * Math.sin(2 * F);
  const sun = 1.915 * Math.sin(M) + 0.02 * Math.sin(2 * M);
  return (((D * 180) / Math.PI + moon - sun) % 360 + 360) % 360;
}

export function phaseName(angle: number): string {
  // The four named moments last about a day
  const near = (at: number) => Math.abs(((angle - at + 540) % 360) - 180) < 6.5;
  if (near(0)) return "Lua nova";
  if (near(90)) return "Quarto crescente";
  if (near(180)) return "Lua cheia";
  if (near(270)) return "Quarto minguante";
  if (angle < 90) return "Lua crescente";
  if (angle < 180) return "Crescente gibosa";
  if (angle < 270) return "Minguante gibosa";
  return "Lua minguante";
}

/** From the south the moon is seen upside down. Without a city, the time zone tells enough. */
export function isSouth(city?: City, zone = Intl.DateTimeFormat().resolvedOptions().timeZone): boolean {
  if (city) return city.latitude < 0;
  return /^(America\/(Sao_Paulo|Bahia|Fortaleza|Recife|Belem|Maceio|Araguaina|Santarem|Manaus|Cuiaba|Campo_Grande|Porto_Velho|Rio_Branco|Noronha|Argentina|Buenos_Aires|Montevideo|Santiago|Asuncion|La_Paz|Lima)|Australia|Antarctica|Pacific\/Auckland|Africa\/(Johannesburg|Maputo|Harare|Luanda))/.test(zone);
}

export type Weather = { temperature: number; rain: number; clouds: number; code: number; sunrise: number; sunset: number };

/** WMO codes, as in "23°, chuva em São Paulo". */
export function weatherName(w: Weather): string {
  const { code } = w;
  if (code >= 95) return "tempestade";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "neve";
  if (code >= 80 || (code >= 61 && code <= 67)) return code === 65 || code === 82 ? "chuva forte" : "chuva";
  if (code >= 51) return "garoa";
  if (code >= 45) return "neblina";
  if (code === 3) return "nublado";
  if (code === 2) return "algumas nuvens";
  return "céu limpo";
}

/** What the scene draws, each from 0 to 1. */
export function drawn(w: Weather | null, now = Date.now()) {
  if (!w) return { rain: 0, clouds: 0, dusk: 0 };
  const name = weatherName(w);
  const rain = { "chuva forte": 1, tempestade: 1, chuva: 0.65, garoa: 0.32 }[name] ?? 0;
  // Strongest when the sun touches the horizon, gone 50 minutes away from it
  const away = Math.min(...[w.sunrise, w.sunset].map((t) => Math.abs(now / 1000 - t))) / 3000;
  const clouds = Math.max(w.clouds, rain ? 0.7 : 0);
  return { rain, clouds, dusk: Math.max(0, 1 - away) ** 1.2 * (1 - clouds * 0.5) };
}

export function useWeather(city?: City): Weather | null {
  const [weather, setWeather] = useState<Weather | null>(null);
  useEffect(() => {
    setWeather(null);
    if (!city) return;
    let gone = false;
    let asked = 0;
    const ask = () => {
      if (document.hidden || Date.now() - asked < 14 * 60000) return;
      asked = Date.now();
      invoke<Weather>("weather", { latitude: city.latitude, longitude: city.longitude }).then(
        (w) => !gone && setWeather(w),
        () => (asked = Date.now() - 12 * 60000), // tries again in a couple of minutes
      );
    };
    ask();
    const timer = window.setInterval(ask, 60000);
    document.addEventListener("visibilitychange", ask);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [city?.latitude, city?.longitude]);
  return weather;
}

/** Everything the scene needs, looked at again every minute. */
export function useSky() {
  const state = useStore();
  const { ambient } = state;
  const weather = useWeather(ambient.city);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => document.hidden || setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const angle = elongation(new Date(now));
  const { city } = ambient;
  const outside = weather && city ? `${Math.round(weather.temperature)}°, ${weatherName(weather)}` : "";
  const says = [ambient.moon && bodyOf(currentProject(state)) === "moon" && phaseName(angle), outside && `${outside} em ${city!.name}`].filter(Boolean).join(" · ");
  return { moon: ambient.moon ? { angle, south: isSouth(city) } : null, ...drawn(weather, now), outside, says };
}

export type Sky = ReturnType<typeof useSky>;
export const SkyContext = createContext<Sky>({ moon: null, rain: 0, clouds: 0, dusk: 0, outside: "", says: "" });
