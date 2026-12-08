import crypto from 'crypto';

/**
 * Pure room-authorisation logic for the Socket.IO collaboration layer (S4/L2).
 *
 * Model:
 *   - The FIRST socket to join a room that does not exist becomes host and receives a secret host token.
 *   - Everyone else is a viewer unless they present the matching token at join time.
 *   - Write events require: socket is in the room AND (socket id is the room's host socket OR the token
 *     was verified at join and cached in socket.data.hostRooms).
 */

export interface RoomAuthRecord {
  /** Socket id of the most recent authenticated host connection (not persisted). */
  hostSocketId: string | null;
  /** sha256 hex digest of the host token (persisted); null for legacy rooms without an owner. */
  hostTokenHash: string | null;
}

export interface JoinPayload {
  roomId: string;
  hostToken?: string;
}

export const MAX_ROOM_ID_LENGTH = 128;

export const generateHostToken = (): string => crypto.randomBytes(32).toString('base64url');

export const hashHostToken = (token: string): string =>
  crypto.createHash('sha256').update(token).digest('hex');

export const isValidRoomId = (roomId: unknown): roomId is string =>
  typeof roomId === 'string' && roomId.trim().length > 0 && roomId.length <= MAX_ROOM_ID_LENGTH;

/**
 * Accepts the legacy string form or `{ roomId, hostToken? }`. Returns null if malformed.
 */
export const parseJoinPayload = (payload: unknown): JoinPayload | null => {
  if (typeof payload === 'string') {
    return isValidRoomId(payload) ? { roomId: payload } : null;
  }
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const p = payload as Record<string, unknown>;
    if (!isValidRoomId(p.roomId)) return null;
    const token = typeof p.hostToken === 'string' && p.hostToken.length > 0 && p.hostToken.length <= 256
      ? p.hostToken
      : undefined;
    return { roomId: p.roomId, hostToken: token };
  }
  return null;
};

/** Constant-time check of a presented token against the stored hash. */
export const verifyHostToken = (room: Pick<RoomAuthRecord, 'hostTokenHash'> | undefined, token?: string): boolean => {
  if (!room?.hostTokenHash || !token) return false;
  const presented = Buffer.from(hashHostToken(token), 'hex');
  const stored = Buffer.from(room.hostTokenHash, 'hex');
  if (presented.length !== stored.length) return false;
  return crypto.timingSafeEqual(presented, stored);
};

export type JoinDecision =
  | { role: 'host'; reason: 'new-room' | 'legacy-claim'; hostToken: string; hostTokenHash: string }
  | { role: 'host'; reason: 'token' }
  | { role: 'viewer'; reason: 'no-token' | 'bad-token' };

/**
 * Decides the role of a joining socket.
 * `room` is undefined when the room does not exist yet.
 * A room that exists but has no owner (loaded from a pre-auth persistence file) is claimed by the first joiner.
 */
export const decideJoinRole = (room: RoomAuthRecord | undefined, presentedToken?: string): JoinDecision => {
  if (!room || !room.hostTokenHash) {
    const hostToken = generateHostToken();
    return {
      role: 'host',
      reason: room ? 'legacy-claim' : 'new-room',
      hostToken,
      hostTokenHash: hashHostToken(hostToken)
    };
  }
  if (presentedToken) {
    return verifyHostToken(room, presentedToken)
      ? { role: 'host', reason: 'token' }
      : { role: 'viewer', reason: 'bad-token' };
  }
  return { role: 'viewer', reason: 'no-token' };
};

export interface WriteAuthInput {
  roomId: unknown;
  /** socket.rooms.has(roomId) */
  socketInRoom: boolean;
  socketId: string;
  roomHostSocketId: string | null | undefined;
  /** socket.data.hostRooms */
  hostRooms: ReadonlySet<string> | undefined;
}

/** True only for a socket that has joined the room AND holds host rights for it. */
export const canWriteToRoom = (input: WriteAuthInput): boolean => {
  if (!isValidRoomId(input.roomId)) return false;
  if (!input.socketInRoom) return false;
  if (input.roomHostSocketId && input.roomHostSocketId === input.socketId) return true;
  return !!input.hostRooms && input.hostRooms.has(input.roomId);
};

/** Cheap size guard: JSON length of a payload, Infinity when it cannot be serialised. */
export const jsonSize = (value: unknown): number => {
  try {
    const s = JSON.stringify(value);
    return typeof s === 'string' ? s.length : 0;
  } catch {
    return Infinity;
  }
};

export const withinSizeLimit = (value: unknown, maxChars: number): boolean => jsonSize(value) <= maxChars;
