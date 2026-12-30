// Hợp đồng xác thực, kho mật mã AES-256-GCM và khoá phiên (auth).

type CryptoRoundTripVerifier = (
  plaintext: string,
) => Promise<{ readonly cipher: string; readonly roundTrip: string; readonly distinct: boolean }>;

interface AuthLockState {
  fails: number;
  lockedUntil: number;
}

type AuthLockReason = 'manual' | 'idle' | 'tab' | 'wipe';

interface AuthSignInResult {
  ok: boolean;
  message?: string;
  warning?: string;
  lockedMs?: number;
}

interface AuthServiceLike {
  readonly signedIn: boolean;
  readonly username: string;
  readonly idleMs: number;
  remainingLockMs(): number;
  signIn(username: string, password: string): Promise<AuthSignInResult>;
  recordStrike?(): AuthSignInResult;
  signOut(reason?: AuthLockReason, broadcast?: boolean): Promise<void>;
  flushPrefs?(): Promise<void>;
  wipeAll(): Promise<void>;
  touch(): void;
}
