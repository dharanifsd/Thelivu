/**
 * THELIVU Jira Admin Page Forge Resolver
 *
 * Exposes backend resolver functions invoked from the Custom UI frontend via `@forge/bridge`:
 * - `getText`                   (Preserved Phase 1 bridge connectivity check)
 * - `getProjects`               (Discovers accessible Jira projects via GET /rest/api/3/project/search)
 * - `getProjectReleases`        (Loads project versions via GET /rest/api/3/project/{projectIdOrKey}/versions)
 * - `getProjectIssues`          (Loads scoped Jira issues via GET /rest/api/3/search/jql and runs deterministic risk rules)
 * - `getReleaseContextGraph`    (Phase 3C/3D: Enriches selected release/project via Teamwork Graph + Context Intelligence)
 * - `generateReleaseAiAnalysis` (Phase 4A: Explains verified release evidence via Forge LLMs `@forge/llm`)
 * - `askReleaseAiQuestion`      (Phase 4A: Answers scoped release questions via Forge LLMs `@forge/llm`)
 *
 * All Jira Cloud REST API and Teamwork Graph API calls run under `api.asUser()`.
 */

import Resolver from '@forge/resolver';
import { chat as forgeLlmChat, list as forgeLlmList } from '@forge/llm';
import {
  JIRA_ERROR_CODES,
  JiraApiError,
  toResolverFailure,
  validateReleaseIdentifier,
} from './services/jiraClient.js';
import {
  fetchAccessibleProjects,
  fetchProjectIssuesAndRisks,
  fetchProjectIssuesInternal,
  fetchProjectReleases,
  resolveCloudId,
} from './services/jiraService.js';
import { analyzeIssues } from './services/riskEngine.js';
import { buildReleaseContextGraph } from './services/teamworkGraphService.js';
import { analyzeReleaseContextInsights } from './services/contextIntelligenceService.js';
import { buildReleaseEvidencePackage } from './services/releaseEvidenceBuilder.js';
import {
  answerReleaseQuestion,
  generateReleaseAnalysis,
} from './services/aiReleaseAnalystService.js';
import { generateManagementReleaseReport } from './services/managementReportService.js';
import {
  getUserScopedCache,
  invalidateUserScopedCache,
  setUserScopedCache,
} from './services/userScopedCache.js';

const resolver = new Resolver();
const RELEASE_BUNDLE_CACHE_TTL_MS = 25 * 1000;

function extractUserIdentity(reqContext) {
  return {
    cloudId: resolveCloudId(reqContext),
    accountId: reqContext?.accountId ? String(reqContext.accountId) : null,
  };
}

function sanitizeClientReleases(rawReleases) {
  if (!Array.isArray(rawReleases)) {
    return [];
  }
  const clean = [];
  for (const rel of rawReleases.slice(0, 50)) {
    if (!rel || typeof rel !== 'object') {
      continue;
    }
    if (rel.id === undefined || rel.id === null || !/^\d{1,18}$/.test(String(rel.id).trim())) {
      continue;
    }
    clean.push({
      id: String(rel.id).trim(),
      name: typeof rel.name === 'string' ? rel.name.slice(0, 120) : '',
      released: Boolean(rel.released),
      archived: Boolean(rel.archived),
      releaseDate:
        typeof rel.releaseDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rel.releaseDate)
          ? rel.releaseDate
          : null,
    });
  }
  return clean;
}

function validateNextPageToken(rawToken) {
  if (rawToken === undefined || rawToken === null || rawToken === '') {
    return null;
  }
  if (typeof rawToken !== 'string' || rawToken.length > 512 || /[\u0000-\u001f\u007f]/.test(rawToken)) {
    throw new JiraApiError(
      JIRA_ERROR_CODES.INVALID_INPUT,
      'Pagination token format is invalid.',
      400
    );
  }
  return rawToken.trim();
}

/**
 * Shared backend helper to assemble verified Jira + Teamwork Graph + Insight context
 * for a project and optional release with per-user isolated short-TTL caching.
 * Never caches failed Jira responses or UNAVAILABLE Teamwork Graph results.
 */
async function loadEnrichedReleaseBundle({
  projectKey,
  rawReleaseId,
  reqContext,
  bypassCache = false,
}) {
  const releaseId = validateReleaseIdentifier(rawReleaseId);
  const scopeKey = `${String(projectKey || '').trim()}::${releaseId}`;
  const userIdentity = extractUserIdentity(reqContext);

  if (bypassCache) {
    invalidateUserScopedCache(userIdentity, 'releaseBundle', scopeKey);
  } else {
    const cached = getUserScopedCache(userIdentity, 'releaseBundle', scopeKey);
    if (cached.hit) {
      return {
        ...cached.value,
        fromCache: true,
      };
    }
  }

  const [{ project, cloudId, issues }, releasesResult] = await Promise.all([
    fetchProjectIssuesInternal({
      projectKey,
      maxResults: 50,
      reqContext,
    }),
    releaseId && releaseId !== 'all'
      ? fetchProjectReleases({ projectKey })
      : Promise.resolve({ releases: [] }),
  ]);

  let selectedRelease = null;
  let scopedIssues = issues;

  if (releaseId && releaseId !== 'all') {
    selectedRelease =
      releasesResult.releases.find((rel) => String(rel.id) === releaseId) || null;

    if (!selectedRelease) {
      return {
        releaseNotFound: true,
        project,
        selectedRelease: null,
        scopedIssues: [],
        cloudId,
      };
    }

    scopedIssues = issues.filter((issue) =>
      Array.isArray(issue.fixVersions)
        ? issue.fixVersions.some((fv) => String(fv.id) === String(selectedRelease.id))
        : false
    );
  }

  const jiraRisks = analyzeIssues({
    issues: scopedIssues,
    selectedRelease,
  });

  const graph = await buildReleaseContextGraph({
    project,
    release: selectedRelease,
    issues: scopedIssues,
    cloudId,
  });

  const intelligence = analyzeReleaseContextInsights({
    issues: scopedIssues,
    graphData: graph,
  });

  const bundle = {
    releaseNotFound: false,
    project,
    selectedRelease,
    scopedIssues,
    cloudId,
    jiraRisks,
    graph,
    intelligence,
    fromCache: false,
  };

  // Cache only when Jira verification succeeded and Teamwork Graph is not UNAVAILABLE
  if (graph?.availability?.status !== 'UNAVAILABLE') {
    setUserScopedCache(
      userIdentity,
      'releaseBundle',
      scopeKey,
      { ok: true, ...bundle },
      RELEASE_BUNDLE_CACHE_TTL_MS
    );
  }

  return bundle;
}

// Preserved Phase 1 connectivity resolver
resolver.define('getText', () => {
  return 'Hello, world!';
});

/**
 * Discovers Jira projects accessible to the current user.
 */
resolver.define('getProjects', async (req) => {
  try {
    const result = await fetchAccessibleProjects({ reqContext: req.context });
    return {
      ok: true,
      ...result,
    };
  } catch (error) {
    return toResolverFailure(error);
  }
});

/**
 * Retrieves versions (releases) for a verified accessible project.
 */
resolver.define('getProjectReleases', async (req) => {
  try {
    const projectKey = req?.payload?.projectKey;
    const result = await fetchProjectReleases({ projectKey });
    return {
      ok: true,
      ...result,
    };
  } catch (error) {
    return toResolverFailure(error);
  }
});

/**
 * Retrieves paginated issues for a verified accessible project and evaluates
 * deterministic release/delivery risk rules on the backend.
 */
resolver.define('getProjectIssues', async (req) => {
  try {
    const projectKey = req?.payload?.projectKey;
    const maxResults = req?.payload?.maxResults;
    const nextPageToken = validateNextPageToken(req?.payload?.nextPageToken);
    const releases = sanitizeClientReleases(req?.payload?.releases);

    const result = await fetchProjectIssuesAndRisks({
      projectKey,
      maxResults,
      nextPageToken,
      releases,
      reqContext: req.context,
    });

    return {
      ok: true,
      ...result,
    };
  } catch (error) {
    return toResolverFailure(error);
  }
});

/**
 * Enriches the selected Jira project/release context using Teamwork Graph curated queries
 * and Phase 3D context intelligence rules under `api.asUser()`.
 */
resolver.define('getReleaseContextGraph', async (req) => {
  try {
    const bundle = await loadEnrichedReleaseBundle({
      projectKey: req?.payload?.projectKey,
      rawReleaseId: req?.payload?.releaseId,
      reqContext: req.context,
      bypassCache: Boolean(req?.payload?.bypassCache),
    });

    if (bundle.releaseNotFound) {
      return {
        ok: true,
        availability: {
          status: 'NOT_CONFIGURED',
          reason: 'Selected release was not found in the verified Jira project.',
        },
        nodes: [],
        edges: [],
        issueEnrichments: [],
        assigneeProfiles: [],
        workloadSummary: {
          totalAssignees: 0,
          totalAssignedWorkItems: 0,
          totalActiveWorkItems: 0,
          totalOtherProjectWorkItems: 0,
          anyPaginationLimited: false,
        },
        contextInsights: [],
        insightSummary: {
          crossProjectWorkloadCount: 0,
          teamOwnershipVisibilityCount: 0,
          teamConcentrationCount: 0,
          totalInsights: 0,
        },
      };
    }

    return {
      ok: true,
      ...bundle.graph,
      contextInsights: bundle.intelligence.insights,
      insightSummary: bundle.intelligence.summary,
    };
  } catch (error) {
    return toResolverFailure(error);
  }
});

/**
 * Generates an evidence-backed AI Release Analysis via Atlassian Forge LLMs (`@forge/llm`).
 * Re-assembles verified Jira + Teamwork Graph evidence strictly on the backend.
 */
resolver.define('generateReleaseAiAnalysis', async (req) => {
  try {
    const compactMode = Boolean(req?.payload?.compactMode);
    const bundle = await loadEnrichedReleaseBundle({
      projectKey: req?.payload?.projectKey,
      rawReleaseId: req?.payload?.releaseId,
      reqContext: req.context,
      bypassCache: Boolean(req?.payload?.bypassCache),
    });

    if (bundle.releaseNotFound) {
      return {
        ok: false,
        error: {
          code: 'INSUFFICIENT_EVIDENCE',
          message: 'Selected release was not found in the verified Jira project.',
        },
      };
    }

    const evidencePackage = buildReleaseEvidencePackage({
      project: bundle.project,
      release: bundle.selectedRelease,
      issues: bundle.scopedIssues,
      jiraRisks: bundle.jiraRisks,
      graphData: bundle.graph,
      contextInsights: bundle.intelligence.insights,
    });

    const aiResult = await generateReleaseAnalysis({
      evidencePackage,
      compactMode,
      chatFn: forgeLlmChat,
      listFn: forgeLlmList,
    });
    return {
      ...aiResult,
      evidenceMetadata: evidencePackage.evidenceMetadata,
    };
  } catch (error) {
    return toResolverFailure(error);
  }
});

/**
 * Answers a scoped engineering question about the selected project/release
 * strictly using backend-verified Jira & Teamwork Graph evidence.
 */
resolver.define('askReleaseAiQuestion', async (req) => {
  try {
    const question = req?.payload?.question;
    if (typeof question !== 'string') {
      return toResolverFailure(
        new JiraApiError(
          JIRA_ERROR_CODES.INVALID_INPUT,
          'Question must be a non-empty text string.',
          400
        )
      );
    }
    const conversationHistory = Array.isArray(req?.payload?.conversationHistory)
      ? req.payload.conversationHistory.slice(-10)
      : [];
    const compactMode = Boolean(req?.payload?.compactMode);
    const bundle = await loadEnrichedReleaseBundle({
      projectKey: req?.payload?.projectKey,
      rawReleaseId: req?.payload?.releaseId,
      reqContext: req.context,
      bypassCache: Boolean(req?.payload?.bypassCache),
    });

    if (bundle.releaseNotFound) {
      return {
        ok: false,
        error: {
          code: 'INSUFFICIENT_EVIDENCE',
          message: 'Selected release was not found in the verified Jira project.',
        },
      };
    }

    const evidencePackage = buildReleaseEvidencePackage({
      project: bundle.project,
      release: bundle.selectedRelease,
      issues: bundle.scopedIssues,
      jiraRisks: bundle.jiraRisks,
      graphData: bundle.graph,
      contextInsights: bundle.intelligence.insights,
    });

    const qaResult = await answerReleaseQuestion({
      question,
      evidencePackage,
      conversationHistory,
      expectedProjectKey: bundle.project.key,
      expectedReleaseId: String(bundle.selectedRelease?.id ?? 'all'),
      compactMode,
      chatFn: forgeLlmChat,
      listFn: forgeLlmList,
    });

    return {
      ...qaResult,
      evidenceMetadata: evidencePackage.evidenceMetadata,
    };
  } catch (error) {
    return toResolverFailure(error);
  }
});

/**
 * Generates an on-demand, management-ready Release Report combining deterministic
 * Jira & Teamwork Graph sections with concise Forge LLM executive framing.
 */
resolver.define('generateManagementReleaseReport', async (req) => {
  try {
    const compactMode = Boolean(req?.payload?.compactMode);
    const bundle = await loadEnrichedReleaseBundle({
      projectKey: req?.payload?.projectKey,
      rawReleaseId: req?.payload?.releaseId,
      reqContext: req.context,
      bypassCache: Boolean(req?.payload?.bypassCache),
    });

    if (bundle.releaseNotFound) {
      return {
        ok: false,
        requestType: 'MANAGEMENT_REPORT',
        error: {
          code: 'INSUFFICIENT_EVIDENCE',
          message: 'Selected release was not found in the verified Jira project.',
        },
      };
    }

    const evidencePackage = buildReleaseEvidencePackage({
      project: bundle.project,
      release: bundle.selectedRelease,
      issues: bundle.scopedIssues,
      jiraRisks: bundle.jiraRisks,
      graphData: bundle.graph,
      contextInsights: bundle.intelligence.insights,
    });

    const reportResult = await generateManagementReleaseReport({
      evidencePackage,
      jiraRisks: bundle.jiraRisks,
      issues: bundle.scopedIssues,
      contextInsights: bundle.intelligence.insights,
      compactMode,
      chatFn: forgeLlmChat,
      listFn: forgeLlmList,
    });

    return {
      ...reportResult,
      evidenceMetadata: evidencePackage.evidenceMetadata,
    };
  } catch (error) {
    return toResolverFailure(error);
  }
});

export const handler = resolver.getDefinitions();
