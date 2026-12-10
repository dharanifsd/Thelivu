/**
 * THELIVU Teamwork Graph GraphQL Client (Phase 3C)
 *
 * Wraps `api.asUser().requestTeamworkGraph(...)` with:
 * - Strict `asUser()` execution (Teamwork Graph is unsupported via `asApp()`).
 * - Mandatory `[company]_[operation]` operation naming (`thelivu_*`).
 * - Unified handling of HTTP errors, GraphQL `errors` payloads (including HTTP 200 auth errors),
 *   rate limits (`429`), and transient `5xx` retries.
 * - Bounded Relay cursor pagination (`first` <= 25, configurable `maxPages`).
 * - Zero PII logging (never logs account IDs, ARIs, tokens, or query variables).
 */

import api from '@forge/api';

const TRANSIENT_STATUS_CODES = new Set([429, 502, 503, 504]);
const MAX_TRANSIENT_RETRIES = 2;
const MAX_TWG_PAGE_SIZE = 25;
const DEFAULT_MAX_PAGES = 4;
const DEFAULT_TWG_TIMEOUT_MS = 12000;

export const TWG_ERROR_CODES = {
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  RATE_LIMITED: 'RATE_LIMITED',
  API_UNAVAILABLE: 'API_UNAVAILABLE',
  GRAPHQL_ERROR: 'GRAPHQL_ERROR',
  NETWORK_ERROR: 'NETWORK_ERROR',
  TIMEOUT: 'TIMEOUT',
  INVALID_INPUT: 'INVALID_INPUT',
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
    return promiseFactory();
  }
  let timerId = null;
  try {
    return await Promise.race([
      promiseFactory(),
      new Promise((_, reject) => {
        timerId = setTimeout(() => {
          const err = new Error('Teamwork Graph request timed out before completing.');
          err.code = TWG_ERROR_CODES.TIMEOUT;
          reject(err);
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
 * Maps HTTP status codes from Teamwork Graph gateway into structured error objects.
 */
export function classifyTwgHttpError(status) {
  if (status === 401 || status === 403) {
    return {
      code: TWG_ERROR_CODES.PERMISSION_DENIED,
      status,
      message:
        'Teamwork Graph permissions are missing or not approved for this user/site.',
    };
  }
  if (status === 429) {
    return {
      code: TWG_ERROR_CODES.RATE_LIMITED,
      status,
      message: 'Teamwork Graph rate limit reached. Please retry shortly.',
    };
  }
  if (status >= 500) {
    return {
      code: TWG_ERROR_CODES.API_UNAVAILABLE,
      status,
      message: 'Teamwork Graph service is temporarily unavailable.',
    };
  }
  return {
    code: TWG_ERROR_CODES.API_UNAVAILABLE,
    status,
    message: `Teamwork Graph request failed with HTTP status ${status}.`,
  };
}

/**
 * Classifies GraphQL `errors` array returned inside an HTTP 200 Teamwork Graph response.
 */
export function classifyTwgGraphQLErrors(errors) {
  const firstError = Array.isArray(errors) && errors.length > 0 ? errors[0] : null;
  if (!firstError) {
    return null;
  }

  const extStatus = Number(firstError?.extensions?.statusCode || 0);
  const classification = String(firstError?.extensions?.classification || '');
  const rawMessage = String(firstError?.message || '');
  const lowerMsg = rawMessage.toLowerCase();

  const isPermissionIssue =
    extStatus === 401 ||
    extStatus === 403 ||
    classification === 'IncorrectAuthException' ||
    lowerMsg.includes('unauthorized') ||
    lowerMsg.includes('forbidden') ||
    lowerMsg.includes('permission') ||
    lowerMsg.includes('scope') ||
    lowerMsg.includes('unauthenticated');

  if (isPermissionIssue) {
    return {
      code: TWG_ERROR_CODES.PERMISSION_DENIED,
      status: extStatus || 403,
      message:
        'Missing Teamwork Graph authorization or required read:graph scopes for this query.',
    };
  }

  if (extStatus === 429) {
    return {
      code: TWG_ERROR_CODES.RATE_LIMITED,
      status: 429,
      message: 'Teamwork Graph rate limit reached. Please retry shortly.',
    };
  }

  // Detect Atlassian upstream GraphQL schema non-null bubbling on edge nodes (e.g.
  // /atlassianUserAssignedJiraWorkItems/edges[0]/node returning null under a non-null type).
  // Sanitize user-facing message while preserving diagnostic category for backend logs.
  const isNonNullEdgeNodeError =
    lowerMsg.includes('was declared as a non-null type') ||
    /\/edges\[\d+\]\/node\b/i.test(rawMessage) ||
    (lowerMsg.includes('non-null') && lowerMsg.includes('wrongly returned a null value'));

  if (isNonNullEdgeNodeError) {
    return {
      code: TWG_ERROR_CODES.GRAPHQL_ERROR,
      diagnosticCode: 'TWG_NON_NULL_NODE_ERROR',
      upstreamLimitation: true,
      status: extStatus || 502,
      message:
        'Atlassian Teamwork Graph could not resolve one or more assigned Jira work items because an upstream non-null edge node returned null. Workload counts for affected assignee(s) are marked incomplete rather than zero.',
    };
  }

  return {
    code: TWG_ERROR_CODES.GRAPHQL_ERROR,
    status: extStatus || 502,
    message: rawMessage || 'Teamwork Graph returned a GraphQL error.',
  };
}

/**
 * Executes a single GraphQL request against Teamwork Graph using `api.asUser().requestTeamworkGraph`.
 * Never throws unhandled exceptions; always returns `{ ok: true, data, retriesUsed, durationMs }`
 * or `{ ok: false, error, retriesUsed, durationMs }`.
 */
export async function executeTeamworkGraphQuery({
  query,
  variables = {},
  operationName,
  timeoutMs = DEFAULT_TWG_TIMEOUT_MS,
  requestGraphFn = null,
}) {
  if (typeof operationName !== 'string' || !/^[a-zA-Z0-9]{3,}_[a-zA-Z0-9]{4,}$/.test(operationName)) {
    return {
      ok: false,
      error: {
        code: TWG_ERROR_CODES.INVALID_INPUT,
        status: 400,
        message: 'Teamwork Graph operationName must match [company]_[operation].',
      },
      retriesUsed: 0,
      durationMs: 0,
    };
  }

  const invokeGraph =
    requestGraphFn ||
    ((q, vars, opName) => api.asUser().requestTeamworkGraph(q, vars, opName));
  const startedAt = Date.now();
  let retriesUsed = 0;

  for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt += 1) {
    let response;
    try {
      response = await runWithTimeout(
        () => invokeGraph(query, variables, operationName),
        timeoutMs
      );
    } catch (err) {
      const isTimeout = err?.code === TWG_ERROR_CODES.TIMEOUT;
      if (attempt < MAX_TRANSIENT_RETRIES) {
        retriesUsed += 1;
        await sleep(300 * (attempt + 1));
        continue;
      }
      return {
        ok: false,
        error: isTimeout
          ? {
              code: TWG_ERROR_CODES.TIMEOUT,
              status: 504,
              message: 'Teamwork Graph request timed out before completing.',
            }
          : {
              code: TWG_ERROR_CODES.NETWORK_ERROR,
              status: 0,
              message: 'Unable to reach Teamwork Graph due to a network or Forge bridge failure.',
            },
        retriesUsed,
        durationMs: Date.now() - startedAt,
      };
    }

    if (!response) {
      return {
        ok: false,
        error: {
          code: TWG_ERROR_CODES.API_UNAVAILABLE,
          status: 502,
          message: 'Teamwork Graph returned an empty response object.',
        },
        retriesUsed,
        durationMs: Date.now() - startedAt,
      };
    }

    if (!response.ok) {
      if (TRANSIENT_STATUS_CODES.has(response.status) && attempt < MAX_TRANSIENT_RETRIES) {
        retriesUsed += 1;
        const delayMs = parseRetryAfterMs(response.headers, attempt);
        await sleep(delayMs);
        continue;
      }

      return {
        ok: false,
        error: classifyTwgHttpError(response.status),
        retriesUsed,
        durationMs: Date.now() - startedAt,
      };
    }

    let parsed;
    try {
      parsed = await response.json();
    } catch (_parseErr) {
      return {
        ok: false,
        error: {
          code: TWG_ERROR_CODES.API_UNAVAILABLE,
          status: response.status || 502,
          message: 'Teamwork Graph returned unreadable JSON.',
        },
        retriesUsed,
        durationMs: Date.now() - startedAt,
      };
    }

    if (Array.isArray(parsed?.errors) && parsed.errors.length > 0) {
      const gqlError = classifyTwgGraphQLErrors(parsed.errors);
      if (
        gqlError?.code === TWG_ERROR_CODES.RATE_LIMITED &&
        attempt < MAX_TRANSIENT_RETRIES
      ) {
        retriesUsed += 1;
        await sleep(400 * (attempt + 1));
        continue;
      }
      // Return partial data if some fields resolved alongside errors, while keeping error explicit
      return {
        ok: false,
        data: parsed?.data || null,
        error: gqlError,
        retriesUsed,
        durationMs: Date.now() - startedAt,
      };
    }

    return {
      ok: true,
      data: parsed?.data || {},
      retriesUsed,
      durationMs: Date.now() - startedAt,
    };
  }

  return {
    ok: false,
    error: {
      code: TWG_ERROR_CODES.API_UNAVAILABLE,
      status: 503,
      message: 'Teamwork Graph request did not complete.',
    },
    retriesUsed,
    durationMs: Date.now() - startedAt,
  };
}

/**
 * Executes a bounded Relay cursor-paginated curated query against Teamwork Graph.
 * Enforces `first <= 25` (SDL maximum), stops after `maxPages`, safely skips null or
 * malformed edge nodes, preserves valid partial nodes alongside GraphQL errors, and
 * advances Relay pagination via `pageInfo.endCursor` and `pageInfo.hasNextPage`.
 */
export async function executePaginatedCuratedQuery({
  query,
  operationName,
  variables = {},
  extractConnection,
  validateNode = null,
  first = MAX_TWG_PAGE_SIZE,
  maxPages = DEFAULT_MAX_PAGES,
  requestGraphFn = null,
}) {
  const boundedFirst = Math.min(Math.max(Number(first) || MAX_TWG_PAGE_SIZE, 1), MAX_TWG_PAGE_SIZE);
  const boundedMaxPages = Math.min(Math.max(Number(maxPages) || DEFAULT_MAX_PAGES, 1), 10);

  const nodes = [];
  const seenCursors = new Set();
  let cursor = null;
  let hasNextPage = false;
  let pagesFetched = 0;
  let malformedEdgeCount = 0;
  let lastError = null;
  let hadError = false;

  for (let page = 0; page < boundedMaxPages; page += 1) {
    const result = await executeTeamworkGraphQuery({
      query,
      operationName,
      variables: {
        ...variables,
        first: boundedFirst,
        after: cursor,
      },
      requestGraphFn,
    });

    if (!result.ok) {
      hadError = true;
      lastError = result.error || {
        code: TWG_ERROR_CODES.GRAPHQL_ERROR,
        status: 502,
        message: 'Teamwork Graph returned a GraphQL error.',
      };
      console.warn(
        `[TWG] op=${operationName} category=${lastError.diagnosticCode || lastError.code || 'UNKNOWN'} status=${lastError.status ?? 'n/a'} retries=${result.retriesUsed ?? 0} durationMs=${result.durationMs ?? 0}`
      );
    }

    // Even when GraphQL returns `errors` (e.g., non-null bubbling on an edge node), inspect
    // partial `result.data` so valid sibling edges and `pageInfo` cursors can still be recovered.
    const connection = result.data ? extractConnection(result.data) : null;
    if (!connection) {
      if (!result.ok) {
        return {
          ok: nodes.length > 0,
          partial: nodes.length > 0,
          nodes,
          hasMore: nodes.length > 0 ? true : hasNextPage,
          malformedEdgeCount,
          pagesFetched,
          error: lastError,
        };
      }
      // Nullable GraphQL connection fields without `errors` represent a valid empty result.
      hasNextPage = false;
      break;
    }

    pagesFetched += 1;

    const edges = Array.isArray(connection.edges) ? connection.edges : [];
    for (const edge of edges) {
      if (!edge || typeof edge !== 'object' || !edge.node || typeof edge.node !== 'object') {
        malformedEdgeCount += 1;
        continue;
      }
      if (typeof validateNode === 'function' && !validateNode(edge.node)) {
        malformedEdgeCount += 1;
        continue;
      }
      nodes.push(edge.node);
    }

    hasNextPage = Boolean(connection.pageInfo?.hasNextPage);
    if (!hasNextPage) {
      break;
    }

    const rawEndCursor = connection.pageInfo?.endCursor;
    const endCursor =
      typeof rawEndCursor === 'string' && rawEndCursor.trim() ? rawEndCursor.trim() : null;

    // Guard against missing/invalid or repeating endCursor when hasNextPage=true to prevent
    // infinite pagination loops and avoid falsely marking incomplete workload as complete.
    if (!endCursor || seenCursors.has(endCursor) || edges.length === 0) {
      console.warn(
        `[TWG] ${operationName} pagination stopped: hasNextPage=true with missing or non-advancing endCursor`
      );
      hadError = true;
      lastError = lastError || {
        code: TWG_ERROR_CODES.API_UNAVAILABLE,
        status: 502,
        message:
          'Teamwork Graph pagination indicated additional results without a valid advancing endCursor.',
      };
      return {
        ok: nodes.length > 0,
        partial: nodes.length > 0,
        nodes,
        hasMore: true,
        malformedEdgeCount,
        pagesFetched,
        error: lastError,
      };
    }

    seenCursors.add(endCursor);
    cursor = endCursor;
  }

  const incomplete = hadError || malformedEdgeCount > 0;
  if (malformedEdgeCount > 0) {
    console.warn(
      `[TWG] ${operationName} skipped ${malformedEdgeCount} null or malformed connection edge(s)`
    );
    lastError = lastError || {
      code: TWG_ERROR_CODES.GRAPHQL_ERROR,
      status: 502,
      message: 'Teamwork Graph returned incomplete or null connection edge nodes.',
    };
  }

  // If errors or malformed edges left zero valid nodes, fail closed (`ok: false`) so missing data
  // is never reported as confirmed zero workload or zero team relationships.
  if (incomplete && nodes.length === 0) {
    return {
      ok: false,
      partial: false,
      nodes: [],
      hasMore: hasNextPage,
      malformedEdgeCount,
      pagesFetched,
      error: lastError,
    };
  }

  return {
    ok: true,
    partial: incomplete,
    nodes,
    hasMore: hasNextPage,
    malformedEdgeCount,
    pagesFetched,
    error: lastError,
  };
}
