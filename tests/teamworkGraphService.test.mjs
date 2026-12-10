import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GET_USER_ASSIGNED_WORK_ITEMS_QUERY,
  GET_USER_TEAMS_QUERY,
  buildAtlassianUserAri,
  buildJiraWorkItemAri,
  buildReleaseContextGraph,
  collectUniqueAssignees,
  pseudonymizeUserNodeId,
} from '../src/services/teamworkGraphService.js';

function mockGraphResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Map(),
    async json() {
      return body;
    },
  };
}

function makeInternalIssue({
  id = '10001',
  key = 'CORE-10',
  summary = 'Release blocker task',
  accountId = '712020:secret-account-id-1',
  displayName = 'Priya S',
} = {}) {
  return {
    id,
    key,
    summary,
    status: 'In Progress',
    statusCategory: 'indeterminate',
    priority: 'High',
    dueDate: '2026-12-20',
    issueUrl: `https://dharanikaurcm.atlassian.net/browse/${key}`,
    assignee: accountId ? { displayName } : null,
    internalIdentity: {
      assigneeAccountId: accountId,
    },
  };
}

test('User ARI and Jira Work Item ARI construction', () => {
  assert.equal(
    buildAtlassianUserAri('712020:abc-123'),
    'ari:cloud:identity::user/712020:abc-123'
  );
  assert.equal(buildAtlassianUserAri(''), null);
  assert.equal(buildAtlassianUserAri(null), null);

  assert.equal(
    buildJiraWorkItemAri('cloud-uuid-1', '10042'),
    'ari:cloud:jira:cloud-uuid-1:issue/10042'
  );
  assert.equal(buildJiraWorkItemAri('', '10042'), null);
  assert.equal(buildJiraWorkItemAri('cloud-uuid-1', ''), null);
});

test('collectUniqueAssignees deduplicates repeated assignees across issues', () => {
  const issues = [
    makeInternalIssue({ id: '1', key: 'CORE-1', accountId: 'acc-1', displayName: 'Priya S' }),
    makeInternalIssue({ id: '2', key: 'CORE-2', accountId: 'acc-1', displayName: 'Priya S' }),
    makeInternalIssue({ id: '3', key: 'CORE-3', accountId: 'acc-2', displayName: 'Arun K' }),
    makeInternalIssue({ id: '4', key: 'CORE-4', accountId: null, displayName: null }),
  ];

  const unique = collectUniqueAssignees(issues);
  assert.equal(unique.length, 2);
  assert.equal(unique[0].issues.length, 2);
  assert.equal(unique[1].issues.length, 1);
});

test('buildReleaseContextGraph handles Relay pagination, workload counts, source attribution, and strips accountIds', async () => {
  const secretAccountId = '712020:super-secret-account-id';
  const issues = [
    makeInternalIssue({
      id: '101',
      key: 'CORE-101',
      accountId: secretAccountId,
      displayName: 'Priya S',
    }),
    makeInternalIssue({
      id: '102',
      key: 'CORE-102',
      accountId: secretAccountId,
      displayName: 'Priya S',
    }),
  ];

  const calls = [];
  const mockGraphFn = async (_query, variables, operationName) => {
    calls.push({ operationName, after: variables.after, userId: variables.userId });

    if (operationName === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: {
          atlassianUserInTeams: {
            edges: [
              {
                cursor: 't1',
                node: {
                  id: 'ari:cloud:identity::team/team-platform',
                  displayName: 'Core Platform Team',
                  description: 'Owns core APIs',
                  profileUrl: 'https://dharanikaurcm.atlassian.net/people/team/team-platform',
                },
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: 't1' },
          },
        },
      });
    }

    if (operationName === 'thelivu_getUserAssignedWorkItems') {
      if (!variables.after) {
        return mockGraphResponse(200, {
          data: {
            atlassianUserAssignedJiraWorkItems: {
              edges: [
                {
                  cursor: 'w1',
                  node: {
                    id: 'ari:cloud:jira:cloud-1:issue/101',
                    issueId: '101',
                    key: 'CORE-101',
                    summary: 'Release blocker task',
                    dueAt: null,
                    resolvedAt: null,
                    webUrl: 'https://dharanikaurcm.atlassian.net/browse/CORE-101',
                    issueType: { name: 'Task' },
                    status: {
                      name: 'In Progress',
                      statusCategory: { key: 'indeterminate', name: 'In Progress' },
                    },
                  },
                },
              ],
              pageInfo: { hasNextPage: true, endCursor: 'w1' },
            },
          },
        });
      }

      return mockGraphResponse(200, {
        data: {
          atlassianUserAssignedJiraWorkItems: {
            edges: [
              {
                cursor: 'w2',
                node: {
                  id: 'ari:cloud:jira:cloud-1:issue/205',
                  issueId: '205',
                  key: 'PAY-205',
                  summary: 'Billing webhook timeout',
                  dueAt: null,
                  resolvedAt: null,
                  webUrl: 'https://dharanikaurcm.atlassian.net/browse/PAY-205',
                  issueType: { name: 'Bug' },
                  status: {
                    name: 'To Do',
                    statusCategory: { key: 'new', name: 'To Do' },
                  },
                },
              },
              {
                cursor: 'w3',
                node: {
                  id: 'ari:cloud:jira:cloud-1:issue/206',
                  issueId: '206',
                  key: 'PAY-206',
                  summary: 'Completed tax fix',
                  dueAt: null,
                  resolvedAt: '2026-12-01T10:00:00.000Z',
                  webUrl: 'https://dharanikaurcm.atlassian.net/browse/PAY-206',
                  issueType: { name: 'Task' },
                  status: {
                    name: 'Done',
                    statusCategory: { key: 'done', name: 'Done' },
                  },
                },
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: 'w3' },
          },
        },
      });
    }

    throw new Error(`Unexpected operation: ${operationName}`);
  };

  const result = await buildReleaseContextGraph({
    project: { key: 'CORE' },
    release: { id: '50', name: 'v2.0', releaseDate: '2026-12-20', released: false, archived: false },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: mockGraphFn,
  });

  // Deduplicated: 1 team call + 2 paginated work-item calls = 3 total calls (not 6!)
  assert.equal(calls.length, 3);
  assert.equal(result.availability.status, 'AVAILABLE');

  // Teams & workload
  assert.equal(result.assigneeProfiles.length, 1);
  assert.equal(result.assigneeProfiles[0].teams.length, 1);
  assert.equal(result.assigneeProfiles[0].teams[0].displayName, 'Core Platform Team');
  assert.deepEqual(result.assigneeProfiles[0].workload, {
    totalAssigned: 3,
    activeAssigned: 2,
    otherProjectAssigned: 2,
    otherProjectActive: 1,
    unclassifiedStatusCount: 0,
    isComplete: true,
    paginationLimited: false,
  });

  // Source attribution checks
  const releaseEdge = result.edges.find((e) => e.relationship === 'RELEASE_INCLUDES_WORK_ITEM');
  const teamEdge = result.edges.find(
    (e) => e.relationship === 'atlassian_user_is_in_atlassian_team'
  );
  assert.equal(releaseEdge.source, 'JIRA_REST');
  assert.equal(teamEdge.source, 'TEAMWORK_GRAPH');

  // Privacy check: raw accountId must NEVER appear anywhere in frontend-safe payload
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(secretAccountId), false);
  assert.equal(
    result.assigneeProfiles[0].assigneeNodeId,
    pseudonymizeUserNodeId(secretAccountId)
  );
});

test('buildReleaseContextGraph handles empty graph results honestly without fabricating relationships', async () => {
  const issues = [makeInternalIssue()];
  const mockGraphFn = async (_q, _vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: {
          atlassianUserInTeams: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } },
        },
      });
    }
    return mockGraphResponse(200, {
      data: {
        atlassianUserAssignedJiraWorkItems: {
          edges: [],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    });
  };

  const result = await buildReleaseContextGraph({
    project: { key: 'CORE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: mockGraphFn,
  });

  assert.equal(result.availability.status, 'AVAILABLE');
  assert.equal(result.assigneeProfiles[0].teams.length, 0);
  assert.equal(
    result.edges.some((e) => e.relationship === 'atlassian_user_is_in_atlassian_team'),
    false
  );
});

test('buildReleaseContextGraph handles missing scopes (GraphQL 403) and API failures as UNAVAILABLE', async () => {
  const issues = [makeInternalIssue()];

  const permissionDeniedFn = async () =>
    mockGraphResponse(200, {
      errors: [
        {
          message: 'Auth category: UNAUTHENTICATED is not allowed',
          extensions: { statusCode: 403, classification: 'IncorrectAuthException' },
        },
      ],
      data: { atlassianUserInTeams: null },
    });

  const deniedResult = await buildReleaseContextGraph({
    project: { key: 'CORE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: permissionDeniedFn,
  });

  assert.equal(deniedResult.availability.status, 'UNAVAILABLE');
  assert.match(deniedResult.availability.reason, /permissions/i);
  assert.equal(deniedResult.assigneeProfiles[0].workload.unavailable, true);

  const networkErrorFn = async () => {
    throw new Error('ECONNRESET');
  };

  const failedResult = await buildReleaseContextGraph({
    project: { key: 'CORE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: networkErrorFn,
  });

  assert.equal(failedResult.availability.status, 'UNAVAILABLE');
});

test('buildReleaseContextGraph reports PARTIAL when one query succeeds and the other fails', async () => {
  const issues = [makeInternalIssue()];
  const partialFn = async (_q, _vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: {
          atlassianUserInTeams: {
            edges: [
              {
                cursor: 't1',
                node: { id: 'ari:cloud:identity::team/t1', displayName: 'Alpha Team' },
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: 't1' },
          },
        },
      });
    }
    return mockGraphResponse(503, {});
  };

  const result = await buildReleaseContextGraph({
    project: { key: 'CORE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: partialFn,
  });

  assert.equal(result.availability.status, 'PARTIAL');
  assert.deepEqual(result.availability.querySummary, {
    teamsSucceeded: 1,
    teamsFailed: 0,
    workItemsSucceeded: 0,
    workItemsFailed: 1,
    paginationLimited: false,
  });
  assert.equal(result.assigneeProfiles[0].teams.length, 1);
  assert.equal(result.assigneeProfiles[0].workload.unavailable, true);
});

test('buildReleaseContextGraph treats clean null GraphQL connections without errors as valid empty AVAILABLE results', async () => {
  const issues = [makeInternalIssue()];
  const nullConnectionFn = async (_q, _vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: { atlassianUserInTeams: null },
      });
    }
    return mockGraphResponse(200, {
      data: {
        atlassianUserAssignedJiraWorkItems: {
          edges: [],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    });
  };

  const result = await buildReleaseContextGraph({
    project: { key: 'CORE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: nullConnectionFn,
  });

  assert.equal(result.availability.status, 'AVAILABLE');
  assert.deepEqual(result.availability.querySummary, {
    teamsSucceeded: 1,
    teamsFailed: 0,
    workItemsSucceeded: 1,
    workItemsFailed: 0,
    paginationLimited: false,
  });
  assert.equal(result.assigneeProfiles[0].teams.length, 0);
  assert.equal(result.assigneeProfiles[0].teamQueryStatus, 'AVAILABLE');
});

test('Queries do not request edges.cursor and succeed when edges omit cursor', async () => {
  assert.equal(/\bcursor\b/.test(GET_USER_ASSIGNED_WORK_ITEMS_QUERY), false);
  assert.equal(/\bcursor\b/.test(GET_USER_TEAMS_QUERY), false);

  const issues = [makeInternalIssue()];
  const noEdgeCursorFn = async (_q, _vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: {
          atlassianUserInTeams: {
            edges: [
              {
                node: {
                  id: 'ari:cloud:identity::team/team-1',
                  displayName: 'Release Team',
                },
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      });
    }
    return mockGraphResponse(200, {
      data: {
        atlassianUserAssignedJiraWorkItems: {
          edges: [
            {
              node: {
                id: 'ari:cloud:jira:cloud-1:issue/901',
                issueId: '901',
                key: 'PAY-901',
                summary: 'Work item without edge cursor',
                status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    });
  };

  const result = await buildReleaseContextGraph({
    project: { key: 'CORE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: noEdgeCursorFn,
  });

  assert.equal(result.availability.status, 'AVAILABLE');
  assert.equal(result.assigneeProfiles[0].workload.totalAssigned, 1);
  assert.equal(result.assigneeProfiles[0].workload.otherProjectActive, 1);
});

test('Multi-page Relay pagination advances via pageInfo.endCursor and guards against missing or repeating endCursor', async () => {
  const issues = [makeInternalIssue()];

  // 1) Multi-page (3 pages) with valid endCursor
  let workPage = 0;
  const multiPageFn = async (_q, vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: {
          atlassianUserInTeams: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } },
        },
      });
    }
    workPage += 1;
    if (workPage === 1) {
      assert.equal(vars.after, null);
      return mockGraphResponse(200, {
        data: {
          atlassianUserAssignedJiraWorkItems: {
            edges: [{ node: { id: 'i1', key: 'PAY-1', summary: 'P1', status: { statusCategory: { key: 'new' } } } }],
            pageInfo: { hasNextPage: true, endCursor: 'cursor-p1' },
          },
        },
      });
    }
    if (workPage === 2) {
      assert.equal(vars.after, 'cursor-p1');
      return mockGraphResponse(200, {
        data: {
          atlassianUserAssignedJiraWorkItems: {
            edges: [{ node: { id: 'i2', key: 'PAY-2', summary: 'P2', status: { statusCategory: { key: 'new' } } } }],
            pageInfo: { hasNextPage: true, endCursor: 'cursor-p2' },
          },
        },
      });
    }
    assert.equal(vars.after, 'cursor-p2');
    return mockGraphResponse(200, {
      data: {
        atlassianUserAssignedJiraWorkItems: {
          edges: [{ node: { id: 'i3', key: 'CORE-3', summary: 'P3', status: { statusCategory: { key: 'done' } } } }],
          pageInfo: { hasNextPage: false, endCursor: 'cursor-p3' },
        },
      },
    });
  };

  const multiResult = await buildReleaseContextGraph({
    project: { key: 'CORE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: multiPageFn,
  });
  assert.equal(multiResult.availability.status, 'AVAILABLE');
  assert.equal(multiResult.assigneeProfiles[0].workload.totalAssigned, 3);
  assert.equal(multiResult.assigneeProfiles[0].workload.isComplete, true);

  // 2) hasNextPage=true with missing endCursor -> PARTIAL & incomplete (not falsely complete)
  const missingCursorFn = async (_q, _vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: {
          atlassianUserInTeams: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } },
        },
      });
    }
    return mockGraphResponse(200, {
      data: {
        atlassianUserAssignedJiraWorkItems: {
          edges: [{ node: { id: 'i1', key: 'PAY-1', summary: 'P1', status: { statusCategory: { key: 'new' } } } }],
          pageInfo: { hasNextPage: true, endCursor: null },
        },
      },
    });
  };

  const missingCursorResult = await buildReleaseContextGraph({
    project: { key: 'CORE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: missingCursorFn,
  });
  assert.equal(missingCursorResult.availability.status, 'PARTIAL');
  assert.equal(missingCursorResult.assigneeProfiles[0].workload.isComplete, false);
  assert.equal(missingCursorResult.assigneeProfiles[0].workload.paginationLimited, true);
  assert.equal(missingCursorResult.assigneeProfiles[0].workItemsQueryStatus, 'PARTIAL');

  // 3) Repeating endCursor -> stops immediately to prevent infinite loop
  let loopCalls = 0;
  const cycleCursorFn = async (_q, _vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: {
          atlassianUserInTeams: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } },
        },
      });
    }
    loopCalls += 1;
    return mockGraphResponse(200, {
      data: {
        atlassianUserAssignedJiraWorkItems: {
          edges: [{ node: { id: `i${loopCalls}`, key: `PAY-${loopCalls}`, summary: 'Loop', status: { statusCategory: { key: 'new' } } } }],
          pageInfo: { hasNextPage: true, endCursor: 'stuck-cursor' },
        },
      },
    });
  };

  const cycleResult = await buildReleaseContextGraph({
    project: { key: 'CORE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: cycleCursorFn,
  });
  assert.equal(loopCalls, 2); // Page 1 gets 'stuck-cursor', page 2 sees 'stuck-cursor' again and breaks
  assert.equal(cycleResult.availability.status, 'PARTIAL');
  assert.equal(cycleResult.assigneeProfiles[0].workload.isComplete, false);
});

test('Failed GraphQL pagination does not produce a false zero workload and sets PARTIAL / UNAVAILABLE accurately', async () => {
  const issues = [makeInternalIssue()];

  // Teams succeeds, work items fails with GraphQL non-null/error -> PARTIAL, workload.unavailable=true (NOT 0)
  const partialGraphQlErrorFn = async (_q, _vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: {
          atlassianUserInTeams: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } },
        },
      });
    }
    return mockGraphResponse(200, {
      errors: [{ message: 'Field error at /atlassianUserAssignedJiraWorkItems' }],
      data: { atlassianUserAssignedJiraWorkItems: null },
    });
  };

  const partialResult = await buildReleaseContextGraph({
    project: { key: 'CORE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: partialGraphQlErrorFn,
  });
  assert.equal(partialResult.availability.status, 'PARTIAL');
  assert.equal(partialResult.assigneeProfiles[0].workload.unavailable, true);
  assert.equal(partialResult.assigneeProfiles[0].workload.totalAssigned, null);
  assert.equal(partialResult.assigneeProfiles[0].workload.isComplete, false);

  // Page 2 fails after page 1 succeeded -> preserves page 1 items, marks PARTIAL and isComplete=false
  let pageCount = 0;
  const page2FailureFn = async (_q, _vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: {
          atlassianUserInTeams: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } },
        },
      });
    }
    pageCount += 1;
    if (pageCount === 1) {
      return mockGraphResponse(200, {
        data: {
          atlassianUserAssignedJiraWorkItems: {
            edges: [{ node: { id: 'i1', key: 'PAY-1', summary: 'First page item', status: { statusCategory: { key: 'new' } } } }],
            pageInfo: { hasNextPage: true, endCursor: 'c1' },
          },
        },
      });
    }
    return mockGraphResponse(200, {
      errors: [{ message: 'Upstream timeout on page 2' }],
      data: { atlassianUserAssignedJiraWorkItems: null },
    });
  };

  const page2FailResult = await buildReleaseContextGraph({
    project: { key: 'CORE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: page2FailureFn,
  });
  assert.equal(page2FailResult.availability.status, 'PARTIAL');
  assert.equal(page2FailResult.assigneeProfiles[0].workload.totalAssigned, 1);
  assert.equal(page2FailResult.assigneeProfiles[0].workload.isComplete, false);
});

test('Handles null edge nodes, missing edges, empty connection, valid nodes mixed with malformed edges, GraphQL partial errors, and pagination after malformed edges', async () => {
  const issues = [makeInternalIssue({ id: '2001', key: 'TDE-1', summary: 'Demo engineering issue' })];

  // 1) Null edge node only (zero valid nodes recovered) -> fails closed (never reports zero workload)
  const nullNodeOnlyFn = async (_q, _vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: { atlassianUserInTeams: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } },
      });
    }
    return mockGraphResponse(200, {
      data: {
        atlassianUserAssignedJiraWorkItems: {
          edges: [{ node: null }, null],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    });
  };

  const nullOnlyResult = await buildReleaseContextGraph({
    project: { key: 'TDE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: nullNodeOnlyFn,
  });
  assert.equal(nullOnlyResult.availability.status, 'PARTIAL');
  assert.equal(nullOnlyResult.assigneeProfiles[0].workItemsQueryStatus, 'GRAPHQL_ERROR');
  assert.equal(nullOnlyResult.assigneeProfiles[0].workload.unavailable, true);
  assert.equal(nullOnlyResult.assigneeProfiles[0].workload.totalAssigned, null);
  assert.equal(nullOnlyResult.workloadSummary.anyIncompleteWorkload, true);

  // 2) Missing edges field with clean connection & no next page -> AVAILABLE empty result without crashing
  const missingEdgesFn = async (_q, _vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: { atlassianUserInTeams: { pageInfo: { hasNextPage: false, endCursor: null } } },
      });
    }
    return mockGraphResponse(200, {
      data: { atlassianUserAssignedJiraWorkItems: { pageInfo: { hasNextPage: false, endCursor: null } } },
    });
  };

  const missingEdgesResult = await buildReleaseContextGraph({
    project: { key: 'TDE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: missingEdgesFn,
  });
  assert.equal(missingEdgesResult.availability.status, 'AVAILABLE');
  assert.equal(missingEdgesResult.assigneeProfiles[0].workload.totalAssigned, 0);
  assert.equal(missingEdgesResult.assigneeProfiles[0].workload.isComplete, true);

  // 3) Empty connection -> AVAILABLE clean zero
  const emptyConnFn = async (_q, _vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: { atlassianUserInTeams: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } },
      });
    }
    return mockGraphResponse(200, {
      data: {
        atlassianUserAssignedJiraWorkItems: {
          edges: [],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    });
  };

  const emptyConnResult = await buildReleaseContextGraph({
    project: { key: 'TDE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: emptyConnFn,
  });
  assert.equal(emptyConnResult.availability.status, 'AVAILABLE');
  assert.equal(emptyConnResult.assigneeProfiles[0].workload.totalAssigned, 0);

  // 4 & 5) GraphQL error on `/atlassianUserAssignedJiraWorkItems/edges[0]/node` WITH partial data
  //        containing valid sibling nodes mixed with null/malformed edges
  const partialWithErrorAndMalformedFn = async (_q, _vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: {
          atlassianUserInTeams: {
            edges: [{ node: { id: 'team-tde', displayName: 'TDE Platform' } }],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      });
    }
    return mockGraphResponse(200, {
      errors: [
        {
          path: ['atlassianUserAssignedJiraWorkItems', 'edges', 0, 'node'],
          message:
            "The field at path '/atlassianUserAssignedJiraWorkItems/edges/0/node' was declared as a non-null type, but the code involved in retrieving data has wrongly returned a null value.",
        },
      ],
      data: {
        atlassianUserAssignedJiraWorkItems: {
          edges: [
            null,
            { node: null },
            { node: {} },
            {
              node: {
                id: 'wi-tde-2',
                key: 'PAY-44',
                summary: 'Recovered valid node',
                status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    });
  };

  const recoveredResult = await buildReleaseContextGraph({
    project: { key: 'TDE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: partialWithErrorAndMalformedFn,
  });
  assert.equal(recoveredResult.availability.status, 'PARTIAL');
  assert.equal(recoveredResult.assigneeProfiles[0].workItemsQueryStatus, 'PARTIAL');
  assert.equal(recoveredResult.assigneeProfiles[0].workload.totalAssigned, 1);
  assert.equal(recoveredResult.assigneeProfiles[0].workload.otherProjectActive, 1);
  assert.equal(recoveredResult.assigneeProfiles[0].workload.isComplete, false);
  assert.equal(recoveredResult.assigneeProfiles[0].assignedWorkItems[0].key, 'PAY-44');
  assert.ok(
    recoveredResult.edges.some(
      (e) => e.to === 'wi-tde-2' && e.source === 'TEAMWORK_GRAPH'
    )
  );

  // 6) Pagination continues after a page whose edges are malformed/null
  let pageCall = 0;
  const paginationAfterMalformedFn = async (_q, vars, op) => {
    if (op === 'thelivu_getUserTeams') {
      return mockGraphResponse(200, {
        data: { atlassianUserInTeams: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } },
      });
    }
    pageCall += 1;
    if (pageCall === 1) {
      assert.equal(vars.after, null);
      return mockGraphResponse(200, {
        errors: [
          {
            path: ['atlassianUserAssignedJiraWorkItems', 'edges', 0, 'node'],
            message: 'Null edge node on page 1',
          },
        ],
        data: {
          atlassianUserAssignedJiraWorkItems: {
            edges: [{ node: null }],
            pageInfo: { hasNextPage: true, endCursor: 'cursor-after-malformed' },
          },
        },
      });
    }
    assert.equal(vars.after, 'cursor-after-malformed');
    return mockGraphResponse(200, {
      data: {
        atlassianUserAssignedJiraWorkItems: {
          edges: [
            {
              node: {
                id: 'wi-page-2',
                key: 'OPS-9',
                summary: 'Recovered on page 2',
                status: { name: 'To Do', statusCategory: { key: 'new' } },
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    });
  };

  const paginatedRecovery = await buildReleaseContextGraph({
    project: { key: 'TDE' },
    issues,
    cloudId: 'cloud-1',
    requestGraphFn: paginationAfterMalformedFn,
  });
  assert.equal(pageCall, 2);
  assert.equal(paginatedRecovery.availability.status, 'PARTIAL');
  assert.equal(paginatedRecovery.assigneeProfiles[0].workload.totalAssigned, 1);
  assert.equal(paginatedRecovery.assigneeProfiles[0].assignedWorkItems[0].key, 'OPS-9');
  assert.equal(paginatedRecovery.assigneeProfiles[0].workload.isComplete, false);
});
