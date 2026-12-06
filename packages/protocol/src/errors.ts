import type { EngineErrorCode } from '@scit-scat/engine';

/** Error codes the server can return, beyond the engine's own rule errors. */
export type AppErrorCode =
  | 'NOT_LOGGED_IN'
  | 'INVALID_REQUEST'
  | 'TABLE_NOT_FOUND'
  | 'TABLE_NAME_TAKEN'
  | 'TABLE_FULL'
  | 'TABLE_STARTED'
  | 'TABLE_CLOSED'
  | 'ALREADY_AT_TABLE'
  | 'NOT_AT_TABLE'
  | 'NOT_CREATOR'
  | 'NOT_ADMIN'
  | 'NOT_ENOUGH_PLAYERS'
  | 'GAME_NOT_STARTED'
  | 'NOT_A_PLAYER'
  | 'CANNOT_KICK_SELF'
  | 'HOST_MUST_STAY'
  | 'STALE_STATE'
  | 'RATE_LIMITED'
  | 'INTERNAL';

export type ErrorCode = AppErrorCode | EngineErrorCode;

export interface ErrorInfo {
  code: ErrorCode;
  message: string;
}
