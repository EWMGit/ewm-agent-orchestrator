import fs from 'node:fs';
import os from 'node:os';
import type { ResourceSnapshot, SystemSettings } from '../types.js';

function readMemoryStatsGb(): { totalGb: number; availableGb: number } {
  // Su Linux (anche dentro Docker), /proc/meminfo riporta MemTotal e MemAvailable reali dell'host
  try {
    if (process.platform === 'linux' && fs.existsSync('/proc/meminfo')) {
      const content = fs.readFileSync('/proc/meminfo', 'utf8');
      const totalMatch = content.match(/^MemTotal:\s+(\d+)\s+kB/m);
      const availMatch = content.match(/^MemAvailable:\s+(\d+)\s+kB/m);
      if (totalMatch && availMatch) {
        const totalGb = Number(totalMatch[1]) / (1024 * 1024);
        const availableGb = Number(availMatch[1]) / (1024 * 1024);
        return {
          totalGb: Math.round(totalGb * 100) / 100,
          availableGb: Math.round(availableGb * 100) / 100,
        };
      }
    }
  } catch {
    // fallback to os module
  }

  const totalGb = os.totalmem() / (1024 ** 3);
  const availableGb = os.freemem() / (1024 ** 3);
  return {
    totalGb: Math.round(totalGb * 100) / 100,
    availableGb: Math.round(availableGb * 100) / 100,
  };
}

export function isDaytime(settings: SystemSettings, now = new Date()): boolean {
  const hour = now.getHours();
  if (settings.day_start_hour <= settings.day_end_hour) {
    return hour >= settings.day_start_hour && hour < settings.day_end_hour;
  }
  return hour >= settings.day_start_hour || hour < settings.day_end_hour;
}

export function evaluateResources(settings: SystemSettings, now = new Date()): ResourceSnapshot {
  const day = isDaytime(settings, now);
  const profile: 'day' | 'night' = day ? 'day' : 'night';
  const activeThreads = day ? settings.day_threads : settings.night_threads;
  const activeModel = day ? settings.day_model : settings.night_model;
  const cooldownSec = day ? settings.day_cooldown_sec : settings.night_cooldown_sec;
  const maxLoad = day ? settings.day_max_load : settings.night_max_load;

  const [load1m, load5m] = os.loadavg();
  const { totalGb, availableGb } = readMemoryStatsGb();
  const usedGb = Math.max(0, Math.round((totalGb - availableGb) * 100) / 100);
  const cpuCores = os.cpus().length;

  let canRun = true;
  let throttleReason: string | null = null;

  if (load1m > maxLoad) {
    canRun = false;
    throttleReason = `Load host troppo alto (${load1m.toFixed(2)} > soglia ${maxLoad} in fascia ${profile})`;
  } else if (availableGb < settings.min_free_ram_gb) {
    canRun = false;
    throttleReason = `RAM disponibile host sotto soglia (${availableGb.toFixed(1)} GB < ${settings.min_free_ram_gb} GB)`;
  }

  return {
    timestamp: now.toISOString(),
    profile,
    activeThreads,
    activeModel,
    numCtx: settings.num_ctx,
    cooldownSec,
    maxLoad,
    minFreeRamGb: settings.min_free_ram_gb,
    hostLoad1m: Math.round(load1m * 100) / 100,
    hostLoad5m: Math.round(load5m * 100) / 100,
    hostTotalRamGb: totalGb,
    hostAvailableRamGb: availableGb,
    hostUsedRamGb: usedGb,
    cpuCores,
    canRun,
    throttleReason,
  };
}
