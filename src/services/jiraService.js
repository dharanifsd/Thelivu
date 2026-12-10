/**
 * THELIVU Jira Data Retrieval & Normalization Service
 *
 * Implements the Jira Cloud REST API v3 integrations required by Phase 2:
 * - Project discovery:  GET /rest/api/3/project/search
 * - Issue retrieval:    GET /rest/api/3/search/jql
 * - Release retrieval:  GET /rest/api/3/project/{projectIdOrKey}/versions
 */

import { getAppContext, route } from '@forge/api';
import {
  JIRA_ERROR_CODES,
  JiraApiError,
  requestJiraAsUserJson,
  resolveSiteOrigin,
  verifyAccessibleProject,
} from './jiraClient.js';
import { analyzeIssues, buildReleaseRisksMap } from './riskEngine.js';

const DEFAULT_PROJECT_PAGE_SIZE = 50;
const MAX_PROJECT_PAGES = 10; // Safety cap (up to 500 projects)
const DEFAULT_ISSUE_PAGE_SIZE = 50;
const MAX_ISSUE_PAGE_SIZE = 100;
const MAX_VERSION_PAGES = 10;

const ISSUE_SEARCH_FIELDS = [
  'summary',
  'status',
  'priority',
  'assignee',
  'reporter',
  'duedate',
  'issuetype',
  'project',
  'created',
  'updated',
  'resolution',
  'issuelinks',
  'fixVersions',
].join(',');

/**
 * Normalizes a Jira project record returned by `/rest/api/3/project/search`.
 */
export function normalizeProject(rawProject, siteOrigin = null) {
  const key = String(rawProject.key || '');
  const browserUrl =
    typeof rawProject.url === 'string' && rawProject.url.startsWith('https://')
      ? rawProject.url
      : siteOrigin && key
      ? `${siteOrigin}/browse/${encodeURIComponent(key)}`
      : null;

  return {
    id: String(rawProject.id),
    key,
    name: String(rawProject.name || key),
    description:
      typeof rawProject.description === 'string' && rawProject.description.trim()
        ? rawProject.description.trim()
        : null,
    projectType: String(rawProject.projectTypeKey || 'unknown'),
    url: browserUrl,
  };
}

/**
 * Normalizes Jira issue links while preserving exact inward/outward directionality
 * so the risk engine never misclassifies blocking relationships.
 */
export function normalizeIssueLinks(rawLinks) {
  if (!Array.isArray(rawLinks)) {
    return [];
  }

  return rawLinks.map((link) => ({
    id: link?.id ? String(link.id) : null,
    typeName: link?.type?.name || '',
    inwardLabel: link?.type?.inward || '',
    outwardLabel: link?.type?.outward || '',
    inwardIssue: link?.inwardIssue
      ? {
          id: String(link.inwardIssue.id || ''),
          key: String(link.inwardIssue.key || ''),
          summary: link.inwardIssue.fields?.summary || '',
          statusCategory: link.inwardIssue.fields?.status?.statusCategory?.key || null,
        }
      : null,
    outwardIssue: link?.outwardIssue
      ? {
          id: String(link.outwardIssue.id || ''),
          key: String(link.outwardIssue.key || ''),
          summary: link.outwardIssue.fields?.summary || '',
          statusCategory: link.outwardIssue.fields?.status?.statusCategory?.key || null,
        }
      : null,
  }));
}

/**
 * Normalizes a Jira issue returned by `/rest/api/3/search/jql` into the schema expected by THELIVU.
 * When `includeInternalIdentity` is true, attaches `internalIdentity` strictly for backend
 * Teamwork Graph ARI construction (never returned to frontend callers).
 */
export function normalizeIssue(
  rawIssue,
  fallbackProjectKey = '',
  siteOrigin = null,
  options = {}
) {
  const fields = rawIssue.fields || {};
  const projectKey = String(fields.project?.key || fallbackProjectKey || '');
  const key = String(rawIssue.key || '');

  const effectiveOrigin = siteOrigin || resolveSiteOrigin(null, rawIssue.self);
  const issueUrl =
    effectiveOrigin && key
      ? `${effectiveOrigin}/browse/${encodeURIComponent(key)}`
      : null;

  const normalized = {
    id: String(rawIssue.id),
    key,
    summary: String(fields.summary || ''),
    status: String(fields.status?.name || 'Unknown'),
    statusCategory: fields.status?.statusCategory?.key || null,
    priority: fields.priority?.name ? String(fields.priority.name) : null,
    assignee: fields.assignee
      ? {
          displayName: String(fields.assignee.displayName || 'Assigned User'),
        }
      : null,
    reporter: fields.reporter
      ? {
          displayName: String(fields.reporter.displayName || 'Unknown'),
        }
      : null,
    dueDate: fields.duedate || null,
    issueType: String(fields.issuetype?.name || 'Issue'),
    projectKey,
    created: fields.created || null,
    updated: fields.updated || null,
    resolution: fields.resolution?.name ? String(fields.resolution.name) : null,
    fixVersions: Array.isArray(fields.fixVersions)
      ? fields.fixVersions.map((version) => ({
          id: String(version.id),
          name: String(version.name || ''),
          released: Boolean(version.released),
          archived: Boolean(version.archived),
          releaseDate: version.releaseDate || null,
        }))
      : [],
    issueLinks: normalizeIssueLinks(fields.issuelinks),
    issueUrl,
  };

  if (options?.includeInternalIdentity) {
    return {
      ...normalized,
      internalIdentity: {
        assigneeAccountId: fields.assignee?.accountId
          ? String(fields.assignee.accountId)
          : null,
      },
    };
  }

  return normalized;
}

/**
 * Normalizes a Jira project version returned by `/rest/api/3/project/{projectIdOrKey}/versions`.
 */
export function normalizeVersion(rawVersion, projectMeta = {}) {
  return {
    id: String(rawVersion.id),
    name: String(rawVersion.name || ''),
    description:
      typeof rawVersion.description === 'string' && rawVersion.description.trim()
        ? rawVersion.description.trim()
        : null,
    startDate: rawVersion.startDate || null,
    releaseDate: rawVersion.releaseDate || null,
    released: Boolean(rawVersion.released),
    archived: Boolean(rawVersion.archived),
    projectId: rawVersion.projectId ? String(rawVersion.projectId) : projectMeta.id || null,
    projectKey: projectMeta.key || null,
    projectName: projectMeta.name || null,
  };
}

/**
 * Discovers Jira projects accessible to the current user via `GET /rest/api/3/project/search`,
 * handling pagination safely.
 */
export async function fetchAccessibleProjects({ reqContext = null, requestFn = null } = {}) {
  const projects = [];
  let startAt = 0;
  let total = 0;
  let isLast = false;
  const siteOrigin = resolveSiteOrigin(reqContext);

  for (let page = 0; page < MAX_PROJECT_PAGES; page += 1) {
    const params = new URLSearchParams({
      startAt: String(startAt),
      maxResults: String(DEFAULT_PROJECT_PAGE_SIZE),
      expand: 'description,url',
    });

    const data = await requestJiraAsUserJson(
      route`/rest/api/3/project/search?${params}`,
      { operation: 'project_search' },
      requestFn
    );

    const values = Array.isArray(data?.values) ? data.values : [];
    const fallbackOrigin =
      siteOrigin || (values[0]?.self ? resolveSiteOrigin(null, values[0].self) : null);

    for (const rawProject of values) {
      projects.push(normalizeProject(rawProject, fallbackOrigin));
    }

    total = typeof data?.total === 'number' ? data.total : projects.length;
    isLast = Boolean(data?.isLast) || values.length === 0 || projects.length >= total;

    if (isLast) {
      break;
    }
    startAt += values.length;
  }

  return {
    projects,
    pagination: {
      total,
      returned: projects.length,
      isLast,
    },
  };
}

/**
 * Retrieves versions (releases) for a verified accessible project via
 * `GET /rest/api/3/project/{projectIdOrKey}/versions`.
 * Supports both array responses and paginated `{ values, isLast, startAt }` responses.
 */
export async function fetchProjectReleases({ projectKey, requestFn = null }) {
  const project = await verifyAccessibleProject(projectKey, requestFn);
  const releases = [];
  let startAt = 0;
  let isLast = true;

  for (let page = 0; page < MAX_VERSION_PAGES; page += 1) {
    const path =
      page === 0
        ? route`/rest/api/3/project/${project.key}/versions`
        : route`/rest/api/3/project/${project.key}/versions?${new URLSearchParams({
            startAt: String(startAt),
          })}`;

    const data = await requestJiraAsUserJson(path, { operation: 'project_versions' }, requestFn);

    if (Array.isArray(data)) {
      for (const rawVersion of data) {
        releases.push(normalizeVersion(rawVersion, project));
      }
      isLast = true;
      break;
    }

    const values = Array.isArray(data?.values) ? data.values : [];
    for (const rawVersion of values) {
      releases.push(normalizeVersion(rawVersion, project));
    }

    const total = typeof data?.total === 'number' ? data.total : releases.length;
    isLast = Boolean(data?.isLast) || values.length === 0 || releases.length >= total;
    if (isLast) {
      break;
    }
    startAt += values.length;
  }

  return {
    project,
    releases,
    pagination: {
      total: releases.length,
      isLast,
    },
  };
}

/**
 * Retrieves project-scoped Jira issues via `GET /rest/api/3/search/jql`,
 * runs deterministic risk rules, and returns normalized issues, risks, and pagination state.
 */
export async function fetchProjectIssuesAndRisks({
  projectKey,
  maxResults = DEFAULT_ISSUE_PAGE_SIZE,
  nextPageToken = null,
  releases = [],
  reqContext = null,
  requestFn = null,
}) {
  const project = await verifyAccessibleProject(projectKey, requestFn);

  const boundedMax = Math.min(
    Math.max(Number(maxResults) || DEFAULT_ISSUE_PAGE_SIZE, 1),
    MAX_ISSUE_PAGE_SIZE
  );

  // Fixed, controlled JQL construction using only the verified canonical project key
  const safeJql = `project = "${project.key}" ORDER BY updated DESC`;

  const params = new URLSearchParams({
    jql: safeJql,
    maxResults: String(boundedMax),
    fields: ISSUE_SEARCH_FIELDS,
  });

  const cleanInputToken =
    typeof nextPageToken === 'string' && nextPageToken.trim() ? nextPageToken.trim() : null;
  if (cleanInputToken) {
    params.set('nextPageToken', cleanInputToken);
  }

  const data = await requestJiraAsUserJson(
    route`/rest/api/3/search/jql?${params}`,
    { operation: 'search_jql' },
    requestFn
  );

  const rawIssues = Array.isArray(data?.issues) ? data.issues : [];
  const siteOrigin = resolveSiteOrigin(reqContext, rawIssues[0]?.self);
  const issues = rawIssues.map((raw) => normalizeIssue(raw, project.key, siteOrigin));

  // Derive release metadata from both passed releases and fixVersions present on issues
  const releaseById = new Map();
  for (const rel of Array.isArray(releases) ? releases : []) {
    releaseById.set(String(rel.id), rel);
  }
  for (const issue of issues) {
    for (const fv of issue.fixVersions) {
      if (!releaseById.has(String(fv.id))) {
        releaseById.set(String(fv.id), fv);
      }
    }
  }

  const risks = analyzeIssues({ issues });
  const releaseRisksByVersionId = buildReleaseRisksMap({
    issues,
    releases: Array.from(releaseById.values()),
  });

  // Guard against non-advancing nextPageToken or empty page loops
  const candidateToken =
    typeof data?.nextPageToken === 'string' && data.nextPageToken.trim()
      ? data.nextPageToken.trim()
      : null;
  const returnedNextToken =
    candidateToken && candidateToken !== cleanInputToken && rawIssues.length > 0
      ? candidateToken
      : null;

  return {
    project,
    issues,
    risks,
    releaseRisksByVersionId,
    pagination: {
      maxResults: boundedMax,
      nextPageToken: returnedNextToken,
      isLast: !returnedNextToken,
    },
  };
}

/**
 * Fetches issue details for the Jira Issue Panel (`jira:issuePanel`) and evaluates
 * deterministic risk rules for that single issue.
 */
export async function fetchSingleIssueRiskContext({
  issueKey,
  reqContext = null,
  requestFn = null,
}) {
  if (typeof issueKey !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,29}-\d+$/.test(issueKey.trim())) {
    throw new JiraApiError(
      JIRA_ERROR_CODES.INVALID_INPUT,
      'A valid Jira issue key is required.',
      400
    );
  }

  const safeKey = issueKey.trim();
  const params = new URLSearchParams({
    fields: ISSUE_SEARCH_FIELDS,
  });

  const rawIssue = await requestJiraAsUserJson(
    route`/rest/api/3/issue/${safeKey}?${params}`,
    {},
    requestFn
  );

  const siteOrigin = resolveSiteOrigin(reqContext, rawIssue?.self);
  const issue = normalizeIssue(rawIssue, '', siteOrigin);
  const primaryFixVersion = issue.fixVersions[0] || null;
  const risks = analyzeIssues({
    issues: [issue],
    selectedRelease: primaryFixVersion,
  });

  return {
    issue,
    risks,
  };
}

/**
 * Resolves the Jira site cloudId from Forge resolver context (`cloudId` or `installContext` ARI)
 * or `@forge/api`'s `getAppContext()`. Safe to call outside Forge runtime in unit tests.
 */
export function resolveCloudId(reqContext = null) {
  if (typeof reqContext?.cloudId === 'string' && reqContext.cloudId.trim()) {
    return reqContext.cloudId.trim();
  }

  const installContext = reqContext?.installContext;
  if (typeof installContext === 'string' && installContext.includes('site/')) {
    const extracted = installContext.split('site/').pop()?.trim();
    if (extracted) {
      return extracted;
    }
  }

  try {
    const appCtx = typeof getAppContext === 'function' ? getAppContext() : null;
    const contextWithCloudId = appCtx?.installation?.contexts?.find(
      (ctx) => typeof ctx?.cloudId === 'string' && ctx.cloudId.trim()
    );
    if (contextWithCloudId?.cloudId) {
      return contextWithCloudId.cloudId.trim();
    }
    const ariStr = appCtx?.installation?.contexts?.[0]?.toString?.();
    if (typeof ariStr === 'string' && ariStr.includes('site/')) {
      const extracted = ariStr.split('site/').pop()?.trim();
      if (extracted) {
        return extracted;
      }
    }
  } catch (_ignore) {
    // Expected when running unit tests outside Forge Lambda runtime
  }

  return null;
}

/**
 * Backend-only helper that fetches project issues with internal `assigneeAccountId`
 * and `cloudId` retained strictly for Teamwork Graph ARI construction.
 * Never return these internal objects directly to the browser.
 */
export async function fetchProjectIssuesInternal({
  projectKey,
  maxResults = DEFAULT_ISSUE_PAGE_SIZE,
  reqContext = null,
  requestFn = null,
}) {
  const project = await verifyAccessibleProject(projectKey, requestFn);

  const boundedMax = Math.min(
    Math.max(Number(maxResults) || DEFAULT_ISSUE_PAGE_SIZE, 1),
    MAX_ISSUE_PAGE_SIZE
  );

  const safeJql = `project = "${project.key}" ORDER BY updated DESC`;
  const params = new URLSearchParams({
    jql: safeJql,
    maxResults: String(boundedMax),
    fields: ISSUE_SEARCH_FIELDS,
  });

  const data = await requestJiraAsUserJson(
    route`/rest/api/3/search/jql?${params}`,
    { operation: 'search_jql_internal' },
    requestFn
  );

  const rawIssues = Array.isArray(data?.issues) ? data.issues : [];
  const siteOrigin = resolveSiteOrigin(reqContext, rawIssues[0]?.self);
  const issues = rawIssues.map((raw) =>
    normalizeIssue(raw, project.key, siteOrigin, { includeInternalIdentity: true })
  );

  return {
    project,
    cloudId: resolveCloudId(reqContext),
    issues,
  };
}

/**
 * Backend-only helper for fetching a single Jira issue with internal `assigneeAccountId`
 * and `cloudId` for Issue Panel Teamwork Graph enrichment.
 */
export async function fetchSingleIssueInternal({
  issueKey,
  reqContext = null,
  requestFn = null,
}) {
  if (typeof issueKey !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,29}-\d+$/.test(issueKey.trim())) {
    throw new JiraApiError(
      JIRA_ERROR_CODES.INVALID_INPUT,
      'A valid Jira issue key is required.',
      400
    );
  }

  const safeKey = issueKey.trim();
  const params = new URLSearchParams({
    fields: ISSUE_SEARCH_FIELDS,
  });

  const rawIssue = await requestJiraAsUserJson(
    route`/rest/api/3/issue/${safeKey}?${params}`,
    {},
    requestFn
  );

  const siteOrigin = resolveSiteOrigin(reqContext, rawIssue?.self);
  const issue = normalizeIssue(rawIssue, '', siteOrigin, { includeInternalIdentity: true });

  return {
    cloudId: resolveCloudId(reqContext),
    issue,
  };
}
