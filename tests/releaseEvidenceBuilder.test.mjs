import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReleaseEvidencePackage,
  extractValidIssueKeys,
  isEvidenceSufficient,
  selectQuestionRelevantEvidence,
} from '../src/services/releaseEvidenceBuilder.js';

function makeIssue(overrides = {}) {
  return {
    id: '10001',
    key: 'KAN-1',
    summary: 'Fix release blocker in auth middleware',
    status: 'In Progress',
    statusCategory: 'indeterminate',
    priority: 'High',
    dueDate: '2026-12-01',
    resolution: null,
    assignee: { displayName: 'Priya S' },
    fixVersions: [{ id: '10', name: 'v1.0' }],
    issueUrl: 'https://dharanikaurcm.atlassian.net/browse/KAN-1',
    internalIdentity: {
      assigneeAccountId: '712020:secret-account-id',
      email: 'priya@example.com',
    },
    ...overrides,
  };
}

test('buildReleaseEvidencePackage constructs complete sanitized evidence and excludes account IDs and secrets', () => {
  const secretAccountId = '712020:secret-account-id';
  const pkg = buildReleaseEvidencePackage({
    project: { key: 'KAN', name: 'Kanban Release', projectType: 'software' },
    release: { id: '10', name: 'v1.0', releaseDate: '2026-12-15', released: false, archived: false },
    issues: [
      makeIssue(),
      makeIssue({
        id: '10002',
        key: 'KAN-2',
        summary: 'Ship telemetry docs',
        status: 'Done',
        statusCategory: 'done',
        priority: 'Low',
        resolution: 'Done',
        assignee: null,
        internalIdentity: null,
      }),
    ],
    jiraRisks: [
      {
        id: 'OVERDUE_ISSUE:KAN-1',
        type: 'OVERDUE_ISSUE',
        title: 'Overdue issue',
        description: 'Past due date',
        severity: 'HIGH',
        issueKey: 'KAN-1',
        recommendedAction: 'Confirm revised delivery date.',
      },
    ],
    graphData: {
      availability: { status: 'AVAILABLE', reason: null },
      assigneeProfiles: [
        {
          assigneeNodeId: 'user:123456',
          displayName: 'Priya S',
          scopedIssueKeys: ['KAN-1'],
          teams: [{ id: 'team-1', displayName: 'Core Team' }],
          assignedWorkItems: [{ key: 'PAY-9', isOtherProject: true, isActive: true }],
          teamQueryStatus: 'AVAILABLE',
          workItemsQueryStatus: 'AVAILABLE',
          workload: {
            totalAssigned: 2,
            activeAssigned: 2,
            otherProjectAssigned: 1,
            otherProjectActive: 1,
            isComplete: true,
            paginationLimited: false,
          },
        },
      ],
      workloadSummary: {
        totalAssignees: 1,
        totalAssignedWorkItems: 2,
        totalActiveWorkItems: 2,
        totalOtherProjectWorkItems: 1,
        anyPaginationLimited: false,
      },
    },
    contextInsights: [
      {
        id: 'CROSS_PROJECT_WORKLOAD:KAN-1',
        type: 'CROSS_PROJECT_WORKLOAD',
        classification: 'SIGNAL',
        title: 'Competing cross-project workload detected',
        description: 'Priya S has 1 active item in PAY.',
        affectedIssueKeys: ['KAN-1'],
        relatedUsers: ['Priya S'],
        relatedTeams: [{ id: 'team-1', displayName: 'Core Team' }],
        evidence: { otherProjectIssueKeys: ['PAY-9'], assigneeAccountId: secretAccountId },
        source: 'JIRA_REST + TEAMWORK_GRAPH',
        recommendation: 'Review competing work with Core Team.',
      },
    ],
    jiraPagination: { isLast: true },
  });

  assert.equal(pkg.project.key, 'KAN');
  assert.equal(pkg.counts.totalIssuesLoaded, 2);
  assert.equal(pkg.counts.unresolvedIssueCount, 1);
  assert.equal(pkg.counts.resolvedIssueCount, 1);
  assert.deepEqual(pkg.evidenceMetadata.sources, ['JIRA_REST', 'TEAMWORK_GRAPH']);
  assert.equal(pkg.evidenceMetadata.teamworkGraphStatus, 'AVAILABLE');
  assert.equal(pkg.evidenceMetadata.limitations.length, 0);

  const validKeys = extractValidIssueKeys(pkg);
  assert.equal(validKeys.has('KAN-1'), true);
  assert.equal(validKeys.has('KAN-2'), true);
  assert.equal(validKeys.has('PAY-9'), true);

  // Privacy check: sensitive fields must never appear
  const serialized = JSON.stringify(pkg);
  assert.equal(serialized.includes(secretAccountId), false);
  assert.equal(serialized.includes('priya@example.com'), false);
  assert.equal(serialized.includes('assigneeAccountId'), false);
});

test('buildReleaseEvidencePackage handles missing Jira data, unavailable TWG, and partial TWG honestly', () => {
  const emptyPkg = buildReleaseEvidencePackage({
    project: { key: 'KAN', name: 'Kanban' },
    issues: [],
    graphData: { availability: { status: 'UNAVAILABLE', reason: 'Missing scopes' } },
  });

  assert.equal(isEvidenceSufficient(emptyPkg).sufficient, false);
  assert.deepEqual(emptyPkg.evidenceMetadata.sources, ['JIRA_REST']);
  assert.equal(
    emptyPkg.evidenceMetadata.limitations.some((l) => l.includes('Zero Jira issues')),
    true
  );
  assert.equal(
    emptyPkg.evidenceMetadata.limitations.some((l) => l.includes('UNAVAILABLE')),
    true
  );

  const partialPkg = buildReleaseEvidencePackage({
    project: { key: 'KAN', name: 'Kanban' },
    issues: [makeIssue()],
    graphData: { availability: { status: 'PARTIAL', reason: 'Pagination capped' } },
    jiraPagination: { isLast: false },
  });

  assert.equal(isEvidenceSufficient(partialPkg).sufficient, true);
  assert.deepEqual(partialPkg.evidenceMetadata.sources, ['JIRA_REST', 'TEAMWORK_GRAPH']);
  assert.equal(
    partialPkg.evidenceMetadata.limitations.some((l) => l.includes('PARTIAL')),
    true
  );
  assert.equal(
    partialPkg.evidenceMetadata.limitations.some((l) => l.includes('paginated')),
    true
  );
});

test('buildReleaseEvidencePackage keeps all Critical/High risks, bounds Medium/Low risks, excludes unverified TWG insights, and enforces maxBytes', () => {
  const manyIssues = Array.from({ length: 30 }, (_, idx) =>
    makeIssue({
      id: `${20000 + idx}`,
      key: `KAN-${idx + 1}`,
      summary: `Long issue summary ${idx + 1} `.repeat(6),
      priority: idx < 5 ? 'Highest' : 'Medium',
      internalIdentity: { assigneeAccountId: `secret-${idx}` },
    })
  );

  const jiraRisks = [
    { id: 'CRIT-1', type: 'BLOCKED_WORK', title: 'Blocked', description: 'Blocked desc', severity: 'CRITICAL', issueKey: 'KAN-1' },
    { id: 'HIGH-1', type: 'OVERDUE_ISSUE', title: 'Overdue', description: 'Overdue desc', severity: 'HIGH', issueKey: 'KAN-2' },
    ...Array.from({ length: 10 }, (_, idx) => ({
      id: `MED-${idx}`,
      type: 'MISSING_DELIVERY_DATE',
      title: 'Missing date',
      description: `Low/Medium detail ${idx}`,
      severity: idx % 2 === 0 ? 'MEDIUM' : 'LOW',
      issueKey: `KAN-${idx + 10}`,
    })),
  ];

  // Unverified TWG (UNAVAILABLE) must exclude TWG insights and assignee profiles
  const unverifiedTwgPkg = buildReleaseEvidencePackage({
    project: { key: 'KAN', name: 'Kanban' },
    issues: manyIssues,
    jiraRisks,
    graphData: {
      availability: { status: 'UNAVAILABLE', reason: 'Missing scopes' },
      assigneeProfiles: [{ displayName: 'Priya S', teams: [{ displayName: 'Core' }] }],
    },
    contextInsights: [
      {
        id: 'UNVERIFIED-1',
        type: 'CROSS_PROJECT_WORKLOAD',
        title: 'Should not appear when UNAVAILABLE',
        affectedIssueKeys: ['KAN-1'],
        source: 'TEAMWORK_GRAPH',
      },
    ],
    maxBytes: 12000,
  });

  // Critical and High risks retained; Medium/Low risk keys bounded (max 6)
  const criticalAndHighKeys = unverifiedTwgPkg.jiraRisks
    .filter((r) => r.sev === 'CRITICAL' || r.sev === 'HIGH')
    .flatMap((r) => r.keys || []);
  const mediumAndLowKeys = unverifiedTwgPkg.jiraRisks
    .filter((r) => r.sev === 'MEDIUM' || r.sev === 'LOW')
    .flatMap((r) => r.keys || []);
  assert.equal(criticalAndHighKeys.length, 2);
  assert.ok(mediumAndLowKeys.length <= 6);

  // Unverified TWG insights and assignees excluded
  assert.equal(unverifiedTwgPkg.contextInsights.length, 0);
  assert.equal(unverifiedTwgPkg.teamworkGraph.assignees.length, 0);
  assert.deepEqual(unverifiedTwgPkg.evidenceMetadata.sources, ['JIRA_REST']);

  // Enforced maxBytes cap (with tight custom budget too)
  assert.ok(Buffer.byteLength(JSON.stringify(unverifiedTwgPkg), 'utf8') <= 12000);
  const tightPkg = buildReleaseEvidencePackage({
    project: { key: 'KAN', name: 'Kanban' },
    issues: manyIssues,
    jiraRisks,
    maxBytes: 3500,
  });
  assert.ok(Buffer.byteLength(JSON.stringify(tightPkg), 'utf8') <= 3500);
});

test('buildReleaseEvidencePackage deduplicates risks by type/severity, assignees, insights, and teams without losing issue keys', () => {
  const pkg = buildReleaseEvidencePackage({
    project: { key: 'KAN', name: 'Kanban' },
    release: { id: '10', name: 'v1.0', releaseDate: '2026-12-20' },
    issues: [
      makeIssue({ key: 'KAN-1' }),
      makeIssue({ key: 'KAN-1' }), // duplicate issue entry
      makeIssue({ key: 'KAN-2', assignee: { displayName: 'Priya S' } }),
    ],
    jiraRisks: [
      { type: 'OVERDUE_ISSUE', severity: 'HIGH', issueKey: 'KAN-1', description: 'Verbose repeated desc' },
      { type: 'OVERDUE_ISSUE', severity: 'HIGH', issueKey: 'KAN-2', description: 'Verbose repeated desc' },
      { type: 'OVERDUE_ISSUE', severity: 'HIGH', issueKey: 'KAN-1', description: 'Duplicate key same rule' },
    ],
    graphData: {
      availability: { status: 'AVAILABLE', reason: null },
      assigneeProfiles: [
        {
          displayName: 'Priya S',
          teams: [{ displayName: 'Core Team' }, { displayName: 'Core Team' }],
          assignedWorkItems: [{ key: 'PAY-9', isOtherProject: true, isActive: true }],
          teamQueryStatus: 'AVAILABLE',
          workItemsQueryStatus: 'AVAILABLE',
          workload: { activeAssigned: 3, otherProjectActive: 1 },
        },
        {
          displayName: 'Priya S',
          teams: [{ displayName: 'Core Team' }],
          assignedWorkItems: [],
          teamQueryStatus: 'AVAILABLE',
          workItemsQueryStatus: 'AVAILABLE',
          workload: { activeAssigned: 3, otherProjectActive: 1 },
        },
      ],
    },
    contextInsights: [
      {
        type: 'CROSS_PROJECT_WORKLOAD',
        severity: 'SIGNAL',
        affectedIssueKeys: ['KAN-1', 'KAN-2'],
        relatedUsers: ['Priya S'],
        relatedTeams: [{ displayName: 'Core Team' }],
      },
      {
        type: 'CROSS_PROJECT_WORKLOAD',
        severity: 'SIGNAL',
        affectedIssueKeys: ['KAN-1', 'KAN-2'],
        relatedUsers: ['Priya S'],
        relatedTeams: [{ displayName: 'Core Team' }],
      },
    ],
  });

  assert.equal(pkg.issues.length, 2);
  // Three OVERDUE_ISSUE/HIGH items grouped into 1 compact risk entry covering ['KAN-1', 'KAN-2']
  assert.equal(pkg.jiraRisks.length, 1);
  assert.deepEqual(pkg.jiraRisks[0].keys, ['KAN-1', 'KAN-2']);
  assert.equal(pkg.jiraRisks[0].description, undefined);
  assert.equal(pkg.teamworkGraph.assignees.length, 1);
  assert.deepEqual(pkg.teamworkGraph.teams, ['Core Team']);
  assert.equal(pkg.contextInsights.length, 1);

  const validKeys = extractValidIssueKeys(pkg);
  assert.equal(validKeys.has('KAN-1'), true);
  assert.equal(validKeys.has('KAN-2'), true);
  assert.equal(validKeys.has('PAY-9'), true);
});

test('selectQuestionRelevantEvidence scopes follow-up and key-specific questions to relevant issues without dropping counts or availability', () => {
  const manyIssues = Array.from({ length: 12 }, (_, idx) =>
    makeIssue({
      id: `${3000 + idx}`,
      key: `TDE-${idx + 1}`,
      summary: `Release item ${idx + 1}`,
      assignee: { displayName: idx === 0 ? 'Priya S' : 'Arjun R' },
    })
  );
  const fullPkg = buildReleaseEvidencePackage({
    project: { key: 'TDE', name: 'Demo Eng' },
    release: { id: '1', name: 'v1.0.0' },
    issues: manyIssues,
    jiraRisks: [
      { type: 'OVERDUE_ISSUE', severity: 'HIGH', issueKey: 'TDE-1' },
      { type: 'OVERDUE_ISSUE', severity: 'HIGH', issueKey: 'TDE-2' },
    ],
    graphData: {
      availability: { status: 'PARTIAL', reason: 'Partial recovery' },
      assigneeProfiles: [
        {
          displayName: 'Priya S',
          teams: [{ displayName: 'Core' }],
          assignedWorkItems: [],
          teamQueryStatus: 'AVAILABLE',
          workItemsQueryStatus: 'AVAILABLE',
          workload: { activeAssigned: 2, otherProjectActive: 0 },
        },
        {
          displayName: 'Arjun R',
          teams: [{ displayName: 'API' }],
          assignedWorkItems: [],
          teamQueryStatus: 'AVAILABLE',
          workItemsQueryStatus: 'AVAILABLE',
          workload: { activeAssigned: 5, otherProjectActive: 1 },
        },
      ],
    },
  });

  // Explicit issue key query narrows issues & assignees cleanly while keeping release counts and availability
  const focused = selectQuestionRelevantEvidence(fullPkg, 'What happens if TDE-1 is delayed?');
  assert.equal(focused.issues.length, 1);
  assert.equal(focused.issues[0].key, 'TDE-1');
  assert.equal(focused.teamworkGraph.assignees.length, 1);
  assert.equal(focused.teamworkGraph.assignees[0].name, 'Priya S');
  assert.equal(focused.counts.totalIssuesLoaded, 12);
  assert.equal(focused.evidenceMetadata.teamworkGraphStatus, 'PARTIAL');
  assert.equal(focused.evidenceMetadata.questionScoped, true);

  // Generic follow-up caps full issue repetition below initial list length
  const followUpGeneric = selectQuestionRelevantEvidence(fullPkg, 'Summarize blockers.', [
    { role: 'user', content: 'How is the release?' },
    { role: 'assistant', content: 'Two overdue items.' },
  ]);
  assert.ok(followUpGeneric.issues.length <= 8);
});
