import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JIRA_ERROR_CODES,
  JiraApiError,
  parseRetryAfterMs as parseJiraRetryAfterMs,
  requestJiraAsUserJson,
} from '../src/services/jiraClient.js';
import { fetchProjectIssuesAndRisks } from '../src/services/jiraService.js';
import {
  TWG_ERROR_CODES,
  classifyTwgGraphQLErrors,
  executePaginatedCuratedQuery,
  executeTeamworkGraphQuery,
} from '../src/services/teamworkGraphClient.js';
import { buildReleaseContextGraph } from '../src/services/teamworkGraphService.js';
import {
  answerReleaseQuestion,
  generateReleaseAnalysis,
} from '../src/services/aiReleaseAnalystService.js';
import { generateManagementReleaseReport } from '../src/services/managementReportService.js';
import { resetModelSelectionCache } from '../src/services/llmModelConfig.js';
import {
  getUserScopedCache,
  invalidateUserScopedCache,
  resetUserScopedCache,
  setUserScopedCache,
} from '../src/services/userScopedCache.js';
import { buildOverviewScopeSummary } from '../static/main-custom-ui/src/utils/overviewScope.js';
import { computeLiveMetrics } from '../static/main-custom-ui/src/utils/liveMetrics.js';

const MOCK_ACTIVE_MODELS = {
  models: [{ model: 'claude-sonnet-5-5', class: 'sonnet', status: 'active' }],
};

const VALID_EVIDENCE = {
  project: { key: 'TDE', name: 'THELIVU Demo Engineering' },
  release: { id: '10001', name: 'v1.0.0', releaseDate: '2026-12-30' },
  counts: {
    totalIssuesLoaded: 2,
    unresolvedIssueCount: 2,
    resolvedIssueCount: 0,
    unassignedUnresolvedCount: 1,
  },
  issues: [
    { key: 'TDE-1', summary: 'Fix payment timeout', status: 'In Progress', priority: 'High', owner: 'Alice' },
    { key: 'TDE-2', summary: 'Assign owner', status: 'To Do', priority: 'Highest', owner: null },
  ],
  jiraRisks: [
    { type: 'OVERDUE_ISSUE', sev: 'HIGH', keys: ['TDE-1'] },
    { type: 'UNASSIGNED_CRITICAL_WORK', sev: 'CRITICAL', keys: ['TDE-2'] },
  ],
  contextInsights: [],
  teamworkGraph: {
    status: 'AVAILABLE',
    reason: null,
    teams: [],
    summary: null,
  },
  evidenceMetadata: {
    sources: ['JIRA_REST'],
    teamworkGraphStatus: 'AVAILABLE',
    jiraPaginationComplete: true,
    limitations: [],
  },
};

test('Jira REST client handles HTTP 429 with numeric/HTTP-date Retry-After and recovers cleanly', async () => {
  const futureDate = new Date(Date.now() + 1500).toUTCString();
  assert.equal(parseJiraRetryAfterMs(new Headers({ 'retry-after': '1' }), 0), 1000);
  const dateDelay = parseJiraRetryAfterMs(new Headers({ 'retry-after': futureDate }), 0, Date.now());
  assert.ok(dateDelay > 0 && dateDelay <= 3000);

  let calls = 0;
  const data = await requestJiraAsUserJson(
    '/rest/api/3/project/search',
    { operation: 'test_429', timeoutMs: 2000 },
    async () => {
      calls += 1;
      if (calls === 1) {
        return {
          ok: false,
          status: 429,
          headers: new Headers({ 'retry-after': '0' }),
          json: async () => ({}),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ values: [{ id: '1', key: 'TDE', name: 'Demo' }] }),
      };
    }
  );

  assert.equal(calls, 2);
  assert.equal(data.values[0].key, 'TDE');
});

test('Jira REST client retries bounded transient 5xx failures and fails cleanly when retries exhaust', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      requestJiraAsUserJson(
        '/rest/api/3/project/TDE',
        { operation: 'test_503', maxRetries: 2, timeoutMs: 2000 },
        async () => {
          calls += 1;
          return {
            ok: false,
            status: 503,
            headers: new Headers(),
            json: async () => ({ message: 'Service unavailable' }),
          };
        }
      ),
    (err) => err instanceof JiraApiError && err.code === JIRA_ERROR_CODES.API_UNAVAILABLE
  );

  assert.equal(calls, 3); // Initial + 2 bounded retries
});

test('Jira REST client enforces bounded request timeouts and classifies PERMISSION_DENIED immediately without retrying', async () => {
  let timeoutCalls = 0;
  await assert.rejects(
    () =>
      requestJiraAsUserJson(
        '/rest/api/3/search/jql',
        { operation: 'test_timeout', timeoutMs: 30, maxRetries: 0 },
        () =>
          new Promise(() => {
            timeoutCalls += 1;
          })
      ),
    (err) => err instanceof JiraApiError && err.code === JIRA_ERROR_CODES.TIMEOUT
  );
  assert.equal(timeoutCalls, 1);

  let permCalls = 0;
  await assert.rejects(
    () =>
      requestJiraAsUserJson(
        '/rest/api/3/project/SECRET',
        { operation: 'test_403' },
        async () => {
          permCalls += 1;
          return {
            ok: false,
            status: 403,
            headers: new Headers(),
            json: async () => ({}),
          };
        }
      ),
    (err) => err instanceof JiraApiError && err.code === JIRA_ERROR_CODES.PERMISSION_DENIED
  );
  assert.equal(permCalls, 1); // Never retry 403
});

test('Jira issue pagination guards against repeating nextPageToken loops', async () => {
  let callIndex = 0;
  const result = await fetchProjectIssuesAndRisks({
    projectKey: 'TDE',
    nextPageToken: 'tok-same',
    requestFn: async () => {
      callIndex += 1;
      if (callIndex === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: '100', key: 'TDE', name: 'Demo' }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          issues: [{ id: '1', key: 'TDE-1', fields: { summary: 'Item 1', issuetype: { name: 'Task' }, status: { name: 'To Do', statusCategory: { key: 'new' } } } }],
          nextPageToken: 'tok-same',
        }),
      };
    },
  });

  assert.equal(result.pagination.nextPageToken, null);
  assert.equal(result.pagination.isLast, true);
});

test('Teamwork Graph detects /edges[0]/node non-null GraphQL error, sanitizes message, and never reports failed workload as zero', async () => {
  const classified = classifyTwgGraphQLErrors([
    {
      message:
        "The field at path '/atlassianUserAssignedJiraWorkItems/edges[0]/node' was declared as a non-null type, but the code involved in retrieving data has wrongly returned a null value.",
      extensions: { classification: 'DataFetchingException' },
    },
  ]);

  assert.equal(classified.code, TWG_ERROR_CODES.GRAPHQL_ERROR);
  assert.equal(classified.diagnosticCode, 'TWG_NON_NULL_NODE_ERROR');
  assert.equal(classified.upstreamLimitation, true);
  assert.ok(!classified.message.includes('edges[0]/node'));

  const graph = await buildReleaseContextGraph({
    project: { key: 'TDE', name: 'Demo' },
    issues: [
      {
        id: '1001',
        key: 'TDE-1',
        summary: 'Test issue',
        status: 'In Progress',
        assignee: { displayName: 'Alice' },
        internalIdentity: { assigneeAccountId: 'acct-1' },
      },
    ],
    cloudId: 'cloud-123',
    requestGraphFn: async (_q, _vars, opName) => {
      if (opName === 'thelivu_getUserTeams') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { atlassianUserInTeams: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: { atlassianUserAssignedJiraWorkItems: null },
          errors: [
            {
              message:
                "The field at path '/atlassianUserAssignedJiraWorkItems/edges[0]/node' was declared as a non-null type, but the code involved in retrieving data has wrongly returned a null value.",
            },
          ],
        }),
      };
    },
  });

  assert.equal(graph.availability.status, 'PARTIAL');
  assert.equal(graph.availability.upstreamLimitation, true);
  assert.equal(graph.workloadSummary.unavailable, true);
  assert.equal(graph.workloadSummary.totalAssignedWorkItems, null);
  assert.equal(graph.workloadSummary.totalActiveWorkItems, null);
  assert.equal(graph.workloadSummary.totalOtherProjectWorkItems, null);
  assert.ok(!graph.availability.reason.includes('/atlassianUserAssignedJiraWorkItems/edges[0]/node'));

  // When 1 edge node is null BUT 3 valid sibling nodes recover, summary preserves recovered partial total (3)
  const partialGraph = await buildReleaseContextGraph({
    project: { key: 'TDE', name: 'Demo' },
    issues: [
      {
        id: '1001',
        key: 'TDE-1',
        summary: 'Test issue',
        status: 'In Progress',
        assignee: { displayName: 'Dharanik' },
        internalIdentity: { assigneeAccountId: 'acct-1' },
      },
    ],
    cloudId: 'cloud-123',
    requestGraphFn: async (_q, _vars, opName) => {
      if (opName === 'thelivu_getUserTeams') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { atlassianUserInTeams: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            atlassianUserAssignedJiraWorkItems: {
              edges: [
                null,
                { node: { id: 'w1', key: 'TDE-1', summary: 'A', status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } } },
                { node: { id: 'w2', key: 'TDE-2', summary: 'B', status: { name: 'To Do', statusCategory: { key: 'new' } } } },
                { node: { id: 'w3', key: 'TDE-3', summary: 'C', status: { name: 'To Do', statusCategory: { key: 'new' } } } },
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
          errors: [
            {
              message:
                "The field at path '/atlassianUserAssignedJiraWorkItems/edges[0]/node' was declared as a non-null type, but the code involved in retrieving data has wrongly returned a null value.",
            },
          ],
        }),
      };
    },
  });

  assert.equal(partialGraph.availability.status, 'PARTIAL');
  assert.equal(partialGraph.workloadSummary.unavailable, false);
  assert.equal(partialGraph.workloadSummary.anyIncompleteWorkload, true);
  assert.equal(partialGraph.workloadSummary.totalAssignedWorkItems, 3);
  assert.equal(partialGraph.workloadSummary.totalActiveWorkItems, 3);
  assert.equal(partialGraph.assigneeProfiles[0].workload.isComplete, false);
  assert.equal(partialGraph.assigneeProfiles[0].workload.paginationLimited, false);
});

test('Teamwork Graph client handles timeouts, HTTP 429 retries, malformed edges, and missing cursors', async () => {
  const timeoutRes = await executeTeamworkGraphQuery({
    query: 'query { ok }',
    operationName: 'thelivu_testTimeout',
    timeoutMs: 25,
    requestGraphFn: () => new Promise(() => {}),
  });
  assert.equal(timeoutRes.ok, false);
  assert.equal(timeoutRes.error.code, TWG_ERROR_CODES.TIMEOUT);

  let rateCalls = 0;
  const pageRes = await executePaginatedCuratedQuery({
    query: 'query { ok }',
    operationName: 'thelivu_testPaginate',
    extractConnection: (d) => d?.conn,
    requestGraphFn: async () => {
      rateCalls += 1;
      if (rateCalls === 1) {
        return {
          ok: false,
          status: 429,
          headers: new Headers({ 'retry-after': '0' }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            conn: {
              edges: [null, { node: null }, { node: { id: 'item-1', key: 'TDE-1' } }],
              pageInfo: { hasNextPage: true, endCursor: null },
            },
          },
        }),
      };
    },
  });

  assert.equal(pageRes.ok, true);
  assert.equal(pageRes.partial, true);
  assert.equal(pageRes.nodes.length, 1);
  assert.equal(pageRes.malformedEdgeCount, 2);
  assert.equal(pageRes.hasMore, true);
});

test('Forge LLM services handle request timeouts cleanly without crashing callers', async () => {
  resetModelSelectionCache();

  const analysisRes = await generateReleaseAnalysis({
    evidencePackage: VALID_EVIDENCE,
    timeoutMs: 25,
    listFn: async () => MOCK_ACTIVE_MODELS,
    chatFn: () => new Promise(() => {}),
  });
  assert.equal(analysisRes.ok, false);
  assert.equal(analysisRes.error.code, 'TIMEOUT');

  const qaRes = await answerReleaseQuestion({
    question: 'Is this release ready?',
    evidencePackage: VALID_EVIDENCE,
    timeoutMs: 25,
    listFn: async () => MOCK_ACTIVE_MODELS,
    chatFn: () => new Promise(() => {}),
  });
  assert.equal(qaRes.ok, false);
  assert.equal(qaRes.error.code, 'TIMEOUT');

  const reportRes = await generateManagementReleaseReport({
    evidencePackage: VALID_EVIDENCE,
    timeoutMs: 25,
    listFn: async () => MOCK_ACTIVE_MODELS,
    chatFn: () => new Promise(() => {}),
  });
  assert.equal(reportRes.ok, false);
  assert.equal(reportRes.error.code, 'TIMEOUT');
});

test('User-scoped cache enforces strict user/cloudId isolation, refuses failures, expires on TTL, and invalidates cleanly', () => {
  resetUserScopedCache();

  const userA = { cloudId: 'site-1', accountId: 'account-A' };
  const userB = { cloudId: 'site-1', accountId: 'account-B' };
  const otherSite = { cloudId: 'site-2', accountId: 'account-A' };

  assert.equal(
    setUserScopedCache({ cloudId: null, accountId: 'account-A' }, 'releaseBundle', 'TDE::all', { ok: true, data: 1 }),
    false
  );
  assert.equal(
    setUserScopedCache(userA, 'releaseBundle', 'TDE::all', { ok: false, error: { code: 'PERMISSION_DENIED' } }),
    false
  );

  assert.equal(
    setUserScopedCache(userA, 'releaseBundle', 'TDE::all', { ok: true, secretCount: 42 }, 5000, 1000),
    true
  );

  assert.equal(getUserScopedCache(userA, 'releaseBundle', 'TDE::all', 2000).hit, true);
  assert.equal(getUserScopedCache(userB, 'releaseBundle', 'TDE::all', 2000).hit, false);
  assert.equal(getUserScopedCache(otherSite, 'releaseBundle', 'TDE::all', 2000).hit, false);

  // Expired after TTL
  assert.equal(getUserScopedCache(userA, 'releaseBundle', 'TDE::all', 7000).hit, false);

  // Explicit invalidation removes userA without affecting other users
  setUserScopedCache(userA, 'releaseBundle', 'KAN::1', { ok: true, v: 1 }, 10000, 1000);
  setUserScopedCache(userB, 'releaseBundle', 'KAN::1', { ok: true, v: 2 }, 10000, 1000);
  assert.equal(invalidateUserScopedCache(userA, 'releaseBundle', 'KAN::1'), 1);
  assert.equal(getUserScopedCache(userA, 'releaseBundle', 'KAN::1', 2000).hit, false);
  assert.equal(getUserScopedCache(userB, 'releaseBundle', 'KAN::1', 2000).hit, true);
});

test('Frontend scope and KPI helpers distinguish empty projects from failed Jira requests', () => {
  const failedMetrics = computeLiveMetrics({
    projectsCount: 1,
    projectsFailed: false,
    issuesFailed: true,
    releasesFailed: false,
    selectedProjectKey: 'TDE',
    releaseCards: [],
    activeRisks: [],
  });

  const openRisksMetric = failedMetrics.find((m) => m.id === 'open-risks');
  assert.equal(openRisksMetric.value, '—');

  const emptyMetrics = computeLiveMetrics({
    projectsCount: 1,
    projectsFailed: false,
    issuesFailed: false,
    releasesFailed: false,
    selectedProjectKey: 'TDE',
    releaseCards: [],
    activeRisks: [],
  });
  assert.equal(emptyMetrics.find((m) => m.id === 'open-risks').value, 0);

  const emptyScope = buildOverviewScopeSummary({
    selectedProject: { key: 'TDE', name: 'Demo' },
    selectedReleaseId: 'all',
    releaseCards: [],
    scopedIssues: [],
    issuesError: null,
  });
  assert.equal(emptyScope.readinessLabel, 'No Releases Configured');
  assert.equal(emptyScope.issueProgressValue, '0 / 0');
});
