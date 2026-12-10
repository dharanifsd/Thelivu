import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JIRA_ERROR_CODES,
  JiraApiError,
  validateProjectIdentifier,
} from '../src/services/jiraClient.js';
import {
  fetchAccessibleProjects,
  fetchProjectIssuesAndRisks,
  fetchProjectReleases,
  resolveCloudId,
} from '../src/services/jiraService.js';

function createMockResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Map(),
    async json() {
      return body;
    },
  };
}

test('validateProjectIdentifier rejects invalid input and JQL injection payloads', () => {
  assert.equal(validateProjectIdentifier('PROJ'), 'PROJ');
  assert.equal(validateProjectIdentifier('10001'), '10001');
  assert.throws(() => validateProjectIdentifier('PROJ" OR project != "X'), JiraApiError);
  assert.throws(() => validateProjectIdentifier(''), JiraApiError);
  assert.throws(() => validateProjectIdentifier(null), JiraApiError);
});

test('fetchAccessibleProjects handles pagination and normalizes Jira projects', async () => {
  let callCount = 0;
  const mockRequest = async (routeObj) => {
    callCount += 1;
    assert.match(routeObj.value, /^\/rest\/api\/3\/project\/search/);
    if (callCount === 1) {
      return createMockResponse(200, {
        total: 2,
        isLast: false,
        values: [
          {
            id: '10000',
            key: 'CORE',
            name: 'Core Platform',
            description: 'Platform work',
            projectTypeKey: 'software',
            self: 'https://demo.atlassian.net/rest/api/3/project/10000',
          },
        ],
      });
    }
    return createMockResponse(200, {
      total: 2,
      isLast: true,
      values: [
        {
          id: '10001',
          key: 'PAY',
          name: 'Payments',
          projectTypeKey: 'software',
          self: 'https://demo.atlassian.net/rest/api/3/project/10001',
        },
      ],
    });
  };

  const result = await fetchAccessibleProjects({ requestFn: mockRequest });
  assert.equal(callCount, 2);
  assert.equal(result.projects.length, 2);
  assert.deepEqual(result.projects[0], {
    id: '10000',
    key: 'CORE',
    name: 'Core Platform',
    description: 'Platform work',
    projectType: 'software',
    url: 'https://demo.atlassian.net/browse/CORE',
  });
});

test('fetchProjectReleases handles empty versions and normalizes version payloads', async () => {
  const mockRequest = async (routeObj) => {
    if (routeObj.value === '/rest/api/3/project/CORE') {
      return createMockResponse(200, { id: '10000', key: 'CORE', name: 'Core Platform' });
    }
    if (routeObj.value === '/rest/api/3/project/CORE/versions') {
      return createMockResponse(200, [
        {
          id: '200',
          name: 'v1.2.0',
          description: 'Holiday release',
          startDate: '2026-11-01',
          releaseDate: '2026-12-20',
          released: false,
          archived: false,
          projectId: 10000,
        },
      ]);
    }
    throw new Error(`Unexpected route: ${routeObj.value}`);
  };

  const result = await fetchProjectReleases({ projectKey: 'CORE', requestFn: mockRequest });
  assert.equal(result.releases.length, 1);
  assert.equal(result.releases[0].name, 'v1.2.0');
  assert.equal(result.releases[0].projectKey, 'CORE');
});

test('fetchProjectIssuesAndRisks handles empty project (0 issues) and propagates permission denied errors', async () => {
  const emptyProjectRequest = async (routeObj) => {
    if (routeObj.value === '/rest/api/3/project/EMPTY') {
      return createMockResponse(200, { id: '10009', key: 'EMPTY', name: 'Empty Project' });
    }
    if (routeObj.value.startsWith('/rest/api/3/search/jql')) {
      return createMockResponse(200, { issues: [] });
    }
    throw new Error(`Unexpected route: ${routeObj.value}`);
  };

  const emptyResult = await fetchProjectIssuesAndRisks({
    projectKey: 'EMPTY',
    requestFn: emptyProjectRequest,
  });
  assert.equal(emptyResult.issues.length, 0);
  assert.equal(emptyResult.risks.length, 0);

  const forbiddenRequest = async () => createMockResponse(403, { message: 'Forbidden' });
  await assert.rejects(
    () => fetchProjectIssuesAndRisks({ projectKey: 'SEC', requestFn: forbiddenRequest }),
    (err) => err instanceof JiraApiError && err.code === JIRA_ERROR_CODES.PERMISSION_DENIED
  );
});

test('resolveCloudId extracts cloudId from direct field or Forge installContext ARI', () => {
  assert.equal(resolveCloudId({ cloudId: 'abc-123' }), 'abc-123');
  assert.equal(
    resolveCloudId({ installContext: 'ari:cloud:jira::site/9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d' }),
    '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d'
  );
  assert.equal(resolveCloudId({}), null);
});
