/**
 * THELIVU Jira Cloud REST API Client
 *
 * Wraps `@forge/api` requests using `api.asUser()` so every Jira Cloud REST API call
 * executes strictly under the active Jira user's permissions.
 *
 * Security & Reliability Principles:
 * - Never logs user PII or sensitive payloads.
 * - Classifies HTTP and network failures into structured error codes so the UI can
 *   distinguish permission errors, unavailable APIs, and network failures from empty data.
 * - Retries only transient failures (429 rate limits and 502/503/504 responses) with
 *   bounded backoff.
 */

import api, { route } from '@forge/api';

const TRANSIENT_STATUS_CODES = new Set([429, 502, 503, 504]);
const MAX_TRANSIENT_RETRIES = 2;
const DEFAULT_JIRA_TIMEOUT_MS = 12000;

export const JIRA_ERROR_CODES = {
  INVALID_INPUT: 'INVALID_INPUT',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  NOT_FOUND: 'NOT_FOUND',
  RATE_LIMITED: 'RATE_LIMITED',
  API_UNAVAILABLE: 'API_UNAVAILABLE',
  NETWORK_ERROR: 'NETWORK_ERROR',
  TIMEOUT: 'TIMEOUT',
};

/**
 * Structured error returned by Jira API calls so resolvers can serialize clean,
 * non-sensitive error metadata to the Custom UI frontend.
 */
export class JiraApiError extends Error {
  constructor(code, message, status = 500) {
    super(message);
    this.name = 'JiraApiError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Maps an HTTP response status code from Jira Cloud into a typed JiraApiError.
 */
export function classifyHttpError(status, detailMessage = '') {
  if (status === 401 || status === 403) {
    return new JiraApiError(
      JIRA_ERROR_CODES.PERMISSION_DENIED,
      'Permission denied. Your Jira account does not have access to view the requested project or issues.',
      status
    );
  }

  if (status === 404) {
    return new JiraApiError(
      JIRA_ERROR_CODES.NOT_FOUND,
      'The requested Jira project or resource could not be found.',
      status
    );
  }

  if (status === 429) {
    return new JiraApiError(
      JIRA_ERROR_CODES.RATE_LIMITED,
      'Jira API rate limit reached. Please retry in a moment.',
      status
    );
  }

  if (status >= 500) {
    return new JiraApiError(
      JIRA_ERROR_CODES.API_UNAVAILABLE,
      'Jira Cloud REST API is temporarily unavailable.',
      status
    );
  }

  return new JiraApiError(
    JIRA_ERROR_CODES.API_UNAVAILABLE,
    detailMessage || `Jira API request failed with status ${status}.`,
    status
  );
}

function cleanHttpErrorDetail(rawDetail, maxLen = 220) {
  if (typeof rawDetail !== 'string') {
    return '';
  }
  const singleLine = rawDetail
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!singleLine) {
    return '';
  }
  return singleLine.length > maxLen ? `${singleLine.slice(0, maxLen - 3)}...` : singleLine;
}

/**
 * Parses `Retry-After` headers supporting both delta-seconds and HTTP-date formats,
 * falling back cleanly to bounded linear backoff (capped at 3,000ms).
 */
export function parseRetryAfterMs(headers, attempt = 0, nowMs = Date.now()) {
  if (headers && typeof headers.get === 'function') {
    const retryAfter = headers.get('retry-after');
    if (typeof retryAfter === 'string' && retryAfter.trim()) {
      const trimmed = retryAfter.trim();
      const seconds = Number(trimmed);
      if (!Number.isNaN(seconds) && seconds >= 0) {
        return Math.min(Math.max(seconds * 1000, 50), 3000);
      }
      const dateMs = Date.parse(trimmed);
      if (!Number.isNaN(dateMs)) {
        const deltaMs = dateMs - nowMs;
        if (deltaMs > 0) {
          return Math.min(deltaMs, 3000);
        }
        return 50;
      }
    }
  }
  return Math.min(400 * (attempt + 1), 2000);
}

async function runWithTimeout(promiseFactory, timeoutMs) {
  if (!timeoutMs || timeoutMs <= 0) {
    return promiseFactory(null);
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timerId = null;

  try {
    return await Promise.race([
      promiseFactory(controller ? controller.signal : null),
      new Promise((_, reject) => {
        timerId = setTimeout(() => {
          if (controller) {
            try {
              controller.abort();
            } catch (_ignore) {
              // Ignore abort cleanup issues
            }
          }
          const timeoutErr = new JiraApiError(
            JIRA_ERROR_CODES.TIMEOUT,
            'Jira Cloud REST API request timed out. Please retry shortly.',
            504
          );
          reject(timeoutErr);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

/**
 * Executes an authenticated Jira REST API request as the current Forge user (`asUser()`).
 * Expects a Forge `Route` object created with the `route` tagged template literal.
 */
export async function requestJiraAsUserJson(targetRoute, options = {}, requestFn = null) {
  const executeRequest =
    requestFn || ((r, opts) => api.asUser().requestJira(r, opts));
  const operation = options.operation || 'jira_rest';
  const timeoutMs =
    typeof options.timeoutMs === 'number' ? options.timeoutMs : DEFAULT_JIRA_TIMEOUT_MS;
  const maxRetries =
    typeof options.maxRetries === 'number'
      ? Math.min(Math.max(options.maxRetries, 0), MAX_TRANSIENT_RETRIES)
      : MAX_TRANSIENT_RETRIES;

  const startedAt = Date.now();
  let lastError = null;
  let retriesUsed = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    let response;
    try {
      response = await runWithTimeout(
        (signal) =>
          executeRequest(targetRoute, {
            headers: {
              Accept: 'application/json',
              ...(options.headers || {}),
            },
            ...(signal ? { signal } : {}),
            ...(options.method ? { method: options.method } : {}),
            ...(options.body ? { body: options.body } : {}),
          }),
        timeoutMs
      );
    } catch (err) {
      lastError =
        err instanceof JiraApiError
          ? err
          : new JiraApiError(
              JIRA_ERROR_CODES.NETWORK_ERROR,
              'Unable to reach Jira Cloud due to a network or Forge bridge failure.',
              0
            );
      if (attempt < maxRetries) {
        retriesUsed += 1;
        await sleep(300 * (attempt + 1));
        continue;
      }
      console.warn(
        `[Jira REST] op=${operation} status=${lastError.status} code=${lastError.code} retries=${retriesUsed} durationMs=${Date.now() - startedAt}`
      );
      throw lastError;
    }

    if (!response) {
      lastError = new JiraApiError(
        JIRA_ERROR_CODES.API_UNAVAILABLE,
        'Jira Cloud returned an empty response object.',
        502
      );
      if (attempt < maxRetries) {
        retriesUsed += 1;
        await sleep(300 * (attempt + 1));
        continue;
      }
      console.warn(
        `[Jira REST] op=${operation} status=502 code=${lastError.code} retries=${retriesUsed} durationMs=${Date.now() - startedAt}`
      );
      throw lastError;
    }

    if (response.ok) {
      try {
        return await response.json();
      } catch (_parseErr) {
        throw new JiraApiError(
          JIRA_ERROR_CODES.API_UNAVAILABLE,
          'Jira Cloud returned an unreadable response payload.',
          response.status || 502
        );
      }
    }

    // Retry transient 429 / 5xx responses within bounded limits
    if (TRANSIENT_STATUS_CODES.has(response.status) && attempt < maxRetries) {
      retriesUsed += 1;
      const delayMs = parseRetryAfterMs(response.headers, attempt);
      await sleep(delayMs);
      continue;
    }

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
    let detail = '';
    try {
      const errBody = await response.json();
      if (Array.isArray(errBody?.errorMessages) && errBody.errorMessages.length > 0) {
        detail = cleanHttpErrorDetail(errBody.errorMessages[0]);
      } else if (typeof errBody?.message === 'string') {
        detail = cleanHttpErrorDetail(errBody.message);
      }
    } catch (_ignore) {
      // Ignore non-JSON error bodies
    }

    const terminalError = classifyHttpError(response.status, detail);
    console.warn(
      `[Jira REST] op=${operation} status=${terminalError.status} code=${terminalError.code} retries=${retriesUsed} durationMs=${Date.now() - startedAt}`
    );
    throw terminalError;
  }

  throw (
    lastError ||
    new JiraApiError(
      JIRA_ERROR_CODES.API_UNAVAILABLE,
      'Jira Cloud REST API request did not complete.',
      503
    )
  );
}

/**
 * Validates a Jira project key or numeric project ID supplied by the frontend.
 * Prevents malformed input or JQL injection before touching Jira endpoints.
 */
export function validateProjectIdentifier(projectIdOrKey) {
  if (typeof projectIdOrKey !== 'string') {
    throw new JiraApiError(
      JIRA_ERROR_CODES.INVALID_INPUT,
      'A valid Jira project key or ID is required.',
      400
    );
  }

  const trimmed = projectIdOrKey.trim();
  const isProjectKey = /^[A-Za-z][A-Za-z0-9_]{0,29}$/.test(trimmed);
  const isNumericId = /^\d{1,18}$/.test(trimmed);

  if (!isProjectKey && !isNumericId) {
    throw new JiraApiError(
      JIRA_ERROR_CODES.INVALID_INPUT,
      'Project identifier format is invalid.',
      400
    );
  }

  return trimmed;
}

/**
 * Validates a Jira version/release identifier supplied by the frontend.
 * Allows empty/'all' (unscoped) or numeric Jira version IDs only.
 */
export function validateReleaseIdentifier(rawReleaseId) {
  if (rawReleaseId === undefined || rawReleaseId === null) {
    return 'all';
  }
  if (typeof rawReleaseId !== 'string' && typeof rawReleaseId !== 'number') {
    throw new JiraApiError(
      JIRA_ERROR_CODES.INVALID_INPUT,
      'Release identifier format is invalid.',
      400
    );
  }
  const trimmed = String(rawReleaseId).trim();
  if (!trimmed || trimmed.toLowerCase() === 'all') {
    return 'all';
  }
  if (!/^\d{1,18}$/.test(trimmed)) {
    throw new JiraApiError(
      JIRA_ERROR_CODES.INVALID_INPUT,
      'Release identifier format is invalid.',
      400
    );
  }
  return trimmed;
}

/**
 * Verifies that the current user can actually access the requested project via `asUser()`,
 * returning its canonical Jira key, ID, and name. Never trusts client-supplied keys blindly.
 */
export async function verifyAccessibleProject(projectIdOrKey, requestFn = null) {
  const safeId = validateProjectIdentifier(projectIdOrKey);
  const project = await requestJiraAsUserJson(
    route`/rest/api/3/project/${safeId}`,
    {},
    requestFn
  );

  if (!project || !project.key) {
    throw new JiraApiError(
      JIRA_ERROR_CODES.NOT_FOUND,
      'Project could not be verified for the current user.',
      404
    );
  }

  return {
    id: String(project.id),
    key: String(project.key),
    name: String(project.name || project.key),
  };
}

/**
 * Resolves a safe browser-facing Jira site origin (`https://<site>.atlassian.net`)
 * from Forge resolver context or non-gateway Jira `self` URLs.
 */
export function resolveSiteOrigin(reqContext, sampleSelfUrl = null) {
  const candidate = reqContext?.siteUrl;
  if (typeof candidate === 'string' && candidate.startsWith('https://')) {
    return candidate.replace(/\/+$/, '');
  }

  if (typeof sampleSelfUrl === 'string' && sampleSelfUrl.startsWith('https://')) {
    try {
      const parsed = new URL(sampleSelfUrl);
      // Forge OAuth gateway URLs (`api.atlassian.com/ex/jira/...`) are API-only, not browser URLs
      if (parsed.hostname !== 'api.atlassian.com') {
        return parsed.origin;
      }
    } catch (_ignore) {
      return null;
    }
  }

  return null;
}

/**
 * Formats an error into a consistent resolver response shape so the Custom UI
 * can reliably distinguish failures from empty Jira datasets.
 */
export function toResolverFailure(error) {
  if (error instanceof JiraApiError) {
    return {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        status: error.status,
      },
    };
  }

  return {
    ok: false,
    error: {
      code: JIRA_ERROR_CODES.API_UNAVAILABLE,
      message: 'An unexpected error occurred while communicating with Jira Cloud.',
      status: 500,
    },
  };
}
