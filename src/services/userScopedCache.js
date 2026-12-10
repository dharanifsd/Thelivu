/**
 * THELIVU Privacy-Isolated, Per-User Short-TTL Memory Cache
 *
 * Designed strictly for single-container Forge resolver reuse across rapid sequential
 * interactions (e.g. Overview Context Graph -> AI Release Analysis -> Q&A -> Management Report).
 *
 * Security & Correctness Guarantees:
 * - Zero external dependencies.
 * - Strictly isolates cache entries by pseudonymized `(cloudId, sha256(accountId))`.
 * - Refuses to cache when user identity (`cloudId` + `accountId`) is missing.
 * - Never caches permission failures, network errors, timeouts, or UNAVAILABLE payloads.
 * - Supports explicit scope invalidation when the user triggers Refresh or switches scope.
 */

import { createHash } from 'node:crypto';

const DEFAULT_TTL_MS = 30 * 1000;
const MAX_CACHE_ENTRIES = 100;

const store = new Map();

function buildUserNamespaceKey(userIdentity) {
  const cloudId =
    typeof userIdentity?.cloudId === 'string' && userIdentity.cloudId.trim()
      ? userIdentity.cloudId.trim()
      : null;
  const accountId =
    typeof userIdentity?.accountId === 'string' && userIdentity.accountId.trim()
      ? userIdentity.accountId.trim()
      : null;

  if (!cloudId || !accountId) {
    return null;
  }

  const hashedUser = createHash('sha256').update(accountId).digest('hex').slice(0, 16);
  return `${cloudId}::${hashedUser}`;
}

function buildEntryKey(userIdentity, operation, scopeKey) {
  const userPrefix = buildUserNamespaceKey(userIdentity);
  if (!userPrefix || !operation || !scopeKey) {
    return null;
  }
  return `${userPrefix}::${operation}::${scopeKey}`;
}

/**
 * Retrieves a cached entry ONLY for the matching `(cloudId, accountId)` user within its TTL.
 */
export function getUserScopedCache(userIdentity, operation, scopeKey, nowMs = Date.now()) {
  const key = buildEntryKey(userIdentity, operation, scopeKey);
  if (!key) {
    return { hit: false, value: null };
  }

  const entry = store.get(key);
  if (!entry) {
    return { hit: false, value: null };
  }

  if (nowMs >= entry.expiresAt) {
    store.delete(key);
    return { hit: false, value: null };
  }

  return {
    hit: true,
    value: entry.value,
    ageMs: Math.max(0, nowMs - entry.storedAt),
  };
}

/**
 * Stores a non-error response strictly under the caller's `(cloudId, accountId)` namespace.
 */
export function setUserScopedCache(
  userIdentity,
  operation,
  scopeKey,
  value,
  ttlMs = DEFAULT_TTL_MS,
  nowMs = Date.now()
) {
  const key = buildEntryKey(userIdentity, operation, scopeKey);
  if (!key || !value || value.ok === false) {
    return false;
  }

  // Bound total memory footprint by evicting the oldest entry if the map exceeds MAX_CACHE_ENTRIES
  if (store.size >= MAX_CACHE_ENTRIES && !store.has(key)) {
    const oldestKey = store.keys().next().value;
    if (oldestKey) {
      store.delete(oldestKey);
    }
  }

  const safeTtl = Math.max(1000, Math.min(Number(ttlMs) || DEFAULT_TTL_MS, 60 * 1000));
  store.set(key, {
    value,
    storedAt: nowMs,
    expiresAt: nowMs + safeTtl,
  });

  return true;
}

/**
 * Invalidates cached entries belonging strictly to the active user (all operations or one scope).
 */
export function invalidateUserScopedCache(userIdentity, operation = null, scopeKey = null) {
  const userPrefix = buildUserNamespaceKey(userIdentity);
  if (!userPrefix) {
    return 0;
  }

  let removed = 0;
  for (const key of Array.from(store.keys())) {
    if (!key.startsWith(`${userPrefix}::`)) {
      continue;
    }
    if (operation && scopeKey && key !== `${userPrefix}::${operation}::${scopeKey}`) {
      continue;
    }
    if (operation && !scopeKey && !key.startsWith(`${userPrefix}::${operation}::`)) {
      continue;
    }
    store.delete(key);
    removed += 1;
  }
  return removed;
}

/**
 * Clears the entire cache (for deterministic unit tests).
 */
export function resetUserScopedCache() {
  store.clear();
}
