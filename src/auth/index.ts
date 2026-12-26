export * from './auth.contract';
export * from './accountCacheStore';
export * from './secureSessionStore';
export * from './accountAuthManager';

import { FplAccountAuthManager } from './accountAuthManager';

/** App-wide singleton manager enforcing isolated per-account sessions & single-flight verification. */
export const fplAuthManager = new FplAccountAuthManager();
