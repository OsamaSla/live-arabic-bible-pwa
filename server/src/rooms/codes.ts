import { randomInt } from 'node:crypto';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@assembly/shared';

/** Generates a cryptographically random, unambiguous room code. */
export function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[randomInt(0, ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

/** Generates a code that is not used by any live or recently ended room. */
export function generateUniqueRoomCode(isTaken: (code: string) => boolean, attempts = 50): string {
  for (let i = 0; i < attempts; i++) {
    const code = generateRoomCode();
    if (!isTaken(code)) return code;
  }
  throw new Error('Could not allocate a unique room code');
}
