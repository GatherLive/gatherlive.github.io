import type {RoomMeta} from '../types.js';
import type {RoomEngine} from '../quiz/engine.js';
import {HttpError} from '../http/api.js';
import {ROOM_LIFETIME_MS} from './autoplay.js';

export const MAX_HOSTING_DAYS = 7;

export interface HostingExtension {
  roomId: string;
  days: number;
}

export function hostingSchedule(engine: RoomEngine, meta: RoomMeta, ownerId: string, change?: HostingExtension) {
  if (meta.ownerId !== ownerId) throw new HttpError(403, 'This room belongs to another host.');
  if (engine.phase !== 'lobby' || engine.isSelfStudy) throw new HttpError(409, 'Extend the room while it is in the lobby.');
  let expiresAt = meta.expiresAt;
  if (change) {
    if (change.roomId !== meta.reportId) throw new HttpError(409, 'The room has changed. Reopen its settings.');
    if (!Number.isInteger(change.days) || change.days < 2 || change.days > MAX_HOSTING_DAYS)
      throw new HttpError(400, 'Choose between 2 and 7 days.');
    expiresAt = Math.max(expiresAt, engine.createdAt + change.days * ROOM_LIFETIME_MS);
  }
  return {
    available: true,
    roomId: meta.reportId,
    createdAt: engine.createdAt,
    expiresAt,
    latestExpiry: engine.createdAt + MAX_HOSTING_DAYS * ROOM_LIFETIME_MS
  };
}
