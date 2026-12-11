import { EventEmitter } from 'node:events';
import type { LiveEvent } from '../types.js';

const MAX_RECENT_LOGS = 150;

class OrchestratorEventBus extends EventEmitter {
  private recentLogs: Array<{ ts: string; level: 'info' | 'warn' | 'error'; msg: string }> = [];

  public emitEvent(type: LiveEvent['type'], payload: unknown): void {
    const event: LiveEvent = {
      type,
      ts: new Date().toISOString(),
      payload,
    };
    this.emit('event', event);
  }

  public log(level: 'info' | 'warn' | 'error', msg: string): void {
    const entry = { ts: new Date().toISOString(), level, msg };
    this.recentLogs.push(entry);
    if (this.recentLogs.length > MAX_RECENT_LOGS) {
      this.recentLogs.shift();
    }
    const prefix = `[orchestrator][${level.toUpperCase()}]`;
    if (level === 'error') console.error(prefix, msg);
    else if (level === 'warn') console.warn(prefix, msg);
    else console.log(prefix, msg);

    this.emitEvent('log', entry);
  }

  public getRecentLogs(): Array<{ ts: string; level: 'info' | 'warn' | 'error'; msg: string }> {
    return [...this.recentLogs];
  }
}

export const eventBus = new OrchestratorEventBus();
eventBus.setMaxListeners(50);
