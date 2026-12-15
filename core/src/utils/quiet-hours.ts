const { getSystemClockMinutes } = require('./utils');

export function parseTimeToMinutes(timeStr: string): number | null {
    const match = String(timeStr || '').match(/^(\d{1,2}):(\d{1,2})$/);
    if (!match) return null;
    const hour = Number.parseInt(match[1], 10);
    const minute = Number.parseInt(match[2], 10);
    if (Number.isNaN(hour) || Number.isNaN(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
    return hour * 60 + minute;
}

/**
 * 计算当前分钟数距离静默时段结束还剩多少分钟。
 * 不在静默时段返回 0；起止相同视为全天静默，返回 Infinity。
 */
export function quietMinutesRemaining(startStr: string, endStr: string, clockMinutes: number): number {
    const start = parseTimeToMinutes(startStr);
    const end = parseTimeToMinutes(endStr);
    if (start === null || end === null) return 0;
    if (start === end) return Infinity;
    const quiet = start < end
        ? clockMinutes >= start && clockMinutes < end
        : clockMinutes >= start || clockMinutes < end;
    return quiet ? (end - clockMinutes + 1440) % 1440 : 0;
}

function readFriendQuietHours() {
    const store = require('../models/store');
    return typeof store.getFriendQuietHours === 'function' ? store.getFriendQuietHours() : null;
}

export function inFriendQuietHours(now?: Date): boolean {
    const cfg = readFriendQuietHours();
    if (!cfg || !cfg.enabled) return false;
    const clockMinutes = now instanceof Date
        ? getSystemClockMinutes(now.getTime())
        : getSystemClockMinutes();
    return quietMinutesRemaining(cfg.start, cfg.end, clockMinutes) > 0;
}

function readFriendStealQuietHours() {
    const store = require('../models/store');
    return typeof store.getFriendStealQuietHours === 'function' ? store.getFriendStealQuietHours() : null;
}

export function inFriendStealQuietHours(now?: Date): boolean {
    const cfg = readFriendStealQuietHours();
    if (!cfg || !cfg.enabled) return false;
    const clockMinutes = now instanceof Date
        ? getSystemClockMinutes(now.getTime())
        : getSystemClockMinutes();
    return quietMinutesRemaining(cfg.start, cfg.end, clockMinutes) > 0;
}

export function inFarmQuietHours(now?: Date): boolean {
    if (!inFriendQuietHours(now)) return false;
    const cfg = readFriendQuietHours();
    return Boolean(cfg && cfg.continueFarm === false);
}
