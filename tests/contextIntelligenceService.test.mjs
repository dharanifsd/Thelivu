import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeReleaseContextInsights } from '../src/services/contextIntelligenceService.js';

function makeIssue(overrides = {}) {
  return {
    id: '10001',
    key: 'CORE-10',
    summary: 'Critical API change',
    status: 'In Progress',
    statusCategory: 'indeterminate',
    priority: 'High',
    resolution: null,
    issueUrl: 'https://dharanikaurcm.atlassian.net/browse/CORE-10',
    assignee: { displayName: 'Priya S' },
    ...overrides,
  };
}

function makeGraph({
  status = 'AVAILABLE',
  reason = null,
  assigneeProfiles = [],
  issueEnrichments = [],
} = {}) {
  return {
    availability: { status, reason },
    assigneeProfiles,
    issueEnrichments,
  };
}

test('CROSS_PROJECT_WORKLOAD triggers for active other-project items and excludes same-project or completed work', () => {
  const issue1 = makeIssue({ id: '1', key: 'CORE-1', priority: 'Medium' });
  const issue2 = makeIssue({ id: '2', key: 'CORE-2', priority: 'High' });

  const graph = makeGraph({
    assigneeProfiles: [
      {
        assigneeNodeId: 'user:priya',
        displayName: 'Priya S',
        teams: [{ id: 'team-1', displayName: 'Core Platform' }],
        assignedWorkItems: [
          { key: 'PAY-99', isOtherProject: true, isActive: true },
          { key: 'CORE-1', isOtherProject: false, isActive: true },
          { key: 'PAY-100', isOtherProject: true, isActive: false },
        ],
        workload: {
          totalAssigned: 3,
          activeAssigned: 2,
          otherProjectAssigned: 2,
          otherProjectActive: 1,
          isComplete: true,
          paginationLimited: false,
        },
        teamQueryStatus: 'AVAILABLE',
        workItemsQueryStatus: 'AVAILABLE',
      },
      {
        assigneeNodeId: 'user:arun',
        displayName: 'Arun K',
        teams: [{ id: 'team-2', displayName: 'Checkout' }],
        assignedWorkItems: [
          { key: 'CORE-2', isOtherProject: false, isActive: true },
          { key: 'PAY-101', isOtherProject: true, isActive: false }, // Done in other project -> excluded
        ],
        workload: {
          totalAssigned: 2,
          activeAssigned: 1,
          otherProjectAssigned: 1,
          otherProjectActive: 0,
          isComplete: true,
          paginationLimited: false,
        },
        teamQueryStatus: 'AVAILABLE',
        workItemsQueryStatus: 'AVAILABLE',
      },
    ],
    issueEnrichments: [
      { issueKey: 'CORE-1', assigneeNodeId: 'user:priya' },
      { issueKey: 'CORE-2', assigneeNodeId: 'user:arun' },
    ],
  });

  const result = analyzeReleaseContextInsights({ issues: [issue1, issue2], graphData: graph });
  const crossInsights = result.insights.filter((i) => i.type === 'CROSS_PROJECT_WORKLOAD');

  assert.equal(crossInsights.length, 1);
  assert.equal(crossInsights[0].id, 'CROSS_PROJECT_WORKLOAD:CORE-1');
  assert.match(crossInsights[0].title, /Competing cross-project workload detected/i);
  assert.equal(crossInsights[0].evidence.otherProjectActiveCount, 1);
  assert.deepEqual(crossInsights[0].evidence.otherProjectIssueKeys, ['PAY-99']);
  assert.deepEqual(crossInsights[0].relatedTeams, [{ id: 'team-1', displayName: 'Core Platform' }]);
});

test('TEAM_OWNERSHIP_VISIBILITY triggers only when team query succeeded with 0 teams for High/Critical unresolved issue', () => {
  const highNoTeam = makeIssue({ id: '1', key: 'CORE-11', priority: 'Highest' });
  const lowNoTeam = makeIssue({ id: '2', key: 'CORE-12', priority: 'Low' });
  const resolvedHighNoTeam = makeIssue({
    id: '3',
    key: 'CORE-13',
    priority: 'Highest',
    resolution: 'Done',
    statusCategory: 'done',
  });

  const graph = makeGraph({
    assigneeProfiles: [
      {
        assigneeNodeId: 'user:priya',
        displayName: 'Priya S',
        teams: [],
        assignedWorkItems: [],
        workload: { totalAssigned: 0, activeAssigned: 0, otherProjectAssigned: 0, otherProjectActive: 0, isComplete: true, paginationLimited: false },
        teamQueryStatus: 'AVAILABLE',
        workItemsQueryStatus: 'AVAILABLE',
      },
    ],
    issueEnrichments: [
      { issueKey: 'CORE-11', assigneeNodeId: 'user:priya' },
      { issueKey: 'CORE-12', assigneeNodeId: 'user:priya' },
      { issueKey: 'CORE-13', assigneeNodeId: 'user:priya' },
    ],
  });

  const result = analyzeReleaseContextInsights({
    issues: [highNoTeam, lowNoTeam, resolvedHighNoTeam],
    graphData: graph,
  });

  assert.equal(result.summary.teamOwnershipVisibilityCount, 1);
  assert.equal(result.insights[0].type, 'TEAM_OWNERSHIP_VISIBILITY');
  assert.equal(
    result.insights[0].title,
    'Team ownership relationship not found in accessible Teamwork Graph data'
  );
  assert.deepEqual(result.insights[0].affectedIssueKeys, ['CORE-11']);
});

test('Unavailable graph or partial team pagination suppresses TEAM_OWNERSHIP_VISIBILITY and never fabricates insights', () => {
  const criticalIssue = makeIssue({ id: '1', key: 'CORE-21', priority: 'Highest' });

  const unavailableGraph = makeGraph({
    status: 'UNAVAILABLE',
    reason: 'Missing read:graph scopes',
    assigneeProfiles: [
      {
        assigneeNodeId: 'user:priya',
        displayName: 'Priya S',
        teams: [],
        teamQueryStatus: 'PERMISSION_DENIED',
        workItemsQueryStatus: 'PERMISSION_DENIED',
        workload: { unavailable: true },
      },
    ],
    issueEnrichments: [{ issueKey: 'CORE-21', assigneeNodeId: 'user:priya' }],
  });

  const unavailableResult = analyzeReleaseContextInsights({
    issues: [criticalIssue],
    graphData: unavailableGraph,
  });
  assert.equal(unavailableResult.insights.length, 0);

  // Partial team query must NOT claim team ownership is missing, while confirmed other-project active work still surfaces
  const partialGraph = makeGraph({
    status: 'PARTIAL',
    reason: 'Team query pagination capped',
    assigneeProfiles: [
      {
        assigneeNodeId: 'user:priya',
        displayName: 'Priya S',
        teams: [],
        assignedWorkItems: [{ key: 'MOB-4', isOtherProject: true, isActive: true }],
        teamQueryStatus: 'PARTIAL',
        workItemsQueryStatus: 'PARTIAL',
        workload: {
          totalAssigned: 1,
          activeAssigned: 1,
          otherProjectAssigned: 1,
          otherProjectActive: 1,
          isComplete: false,
          paginationLimited: true,
        },
      },
    ],
    issueEnrichments: [{ issueKey: 'CORE-21', assigneeNodeId: 'user:priya' }],
  });

  const partialResult = analyzeReleaseContextInsights({
    issues: [criticalIssue],
    graphData: partialGraph,
  });
  assert.equal(partialResult.summary.teamOwnershipVisibilityCount, 0);
  assert.equal(partialResult.summary.crossProjectWorkloadCount, 1);
  assert.equal(partialResult.insights[0].evidence.paginationLimited, true);
});

test('TEAM_CONCENTRATION detects 2+ High/Critical unresolved issues in the same team and deduplicates repeated issues', () => {
  const issueA = makeIssue({ id: '1', key: 'CORE-30', priority: 'High' });
  const issueB = makeIssue({
    id: '2',
    key: 'CORE-31',
    priority: 'Highest',
    assignee: { displayName: 'Arun K' },
  });
  const lowIssue = makeIssue({ id: '3', key: 'CORE-32', priority: 'Low' });

  const sharedTeam = { id: 'team-platform', displayName: 'Platform Core' };

  const graph = makeGraph({
    assigneeProfiles: [
      {
        assigneeNodeId: 'user:priya',
        displayName: 'Priya S',
        teams: [sharedTeam],
        assignedWorkItems: [],
        workload: { totalAssigned: 0, activeAssigned: 0, otherProjectAssigned: 0, otherProjectActive: 0, isComplete: true, paginationLimited: false },
        teamQueryStatus: 'AVAILABLE',
        workItemsQueryStatus: 'AVAILABLE',
      },
      {
        assigneeNodeId: 'user:arun',
        displayName: 'Arun K',
        teams: [sharedTeam],
        assignedWorkItems: [],
        workload: { totalAssigned: 0, activeAssigned: 0, otherProjectAssigned: 0, otherProjectActive: 0, isComplete: true, paginationLimited: false },
        teamQueryStatus: 'AVAILABLE',
        workItemsQueryStatus: 'AVAILABLE',
      },
    ],
    issueEnrichments: [
      { issueKey: 'CORE-30', assigneeNodeId: 'user:priya' },
      { issueKey: 'CORE-31', assigneeNodeId: 'user:arun' },
      { issueKey: 'CORE-32', assigneeNodeId: 'user:priya' },
    ],
  });

  // Duplicate issueA in input must NOT double-count
  const dupOnlyResult = analyzeReleaseContextInsights({
    issues: [issueA, issueA, lowIssue],
    graphData: graph,
  });
  assert.equal(dupOnlyResult.summary.teamConcentrationCount, 0);

  // Two distinct High/Highest issues in the same team trigger TEAM_CONCENTRATION
  const result = analyzeReleaseContextInsights({
    issues: [issueA, issueA, issueB, lowIssue],
    graphData: graph,
  });
  assert.equal(result.summary.teamConcentrationCount, 1);
  const conc = result.insights.find((i) => i.type === 'TEAM_CONCENTRATION');
  assert.equal(conc.id, 'TEAM_CONCENTRATION:team-platform');
  assert.deepEqual(conc.affectedIssueKeys, ['CORE-30', 'CORE-31']);
  assert.deepEqual(conc.relatedUsers, ['Priya S', 'Arun K']);
  assert.equal(conc.evidence.affectedIssueCount, 2);
});

test('Missing assignees produce zero fabricated context insights', () => {
  const unassigned = makeIssue({ id: '9', key: 'CORE-99', priority: 'Highest', assignee: null });
  const graph = makeGraph({ status: 'NOT_CONFIGURED', reason: 'No assigned issues' });

  const result = analyzeReleaseContextInsights({ issues: [unassigned], graphData: graph });
  assert.equal(result.insights.length, 0);
  assert.equal(result.summary.totalInsights, 0);
});
