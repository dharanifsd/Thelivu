import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeIssues,
  buildReleaseRisksMap,
  evaluateBlockedWork,
  evaluateIncompleteReleaseScope,
  evaluateMissingDeliveryDate,
  evaluateOverdueIssue,
  evaluateUnassignedCriticalWork,
} from '../src/services/riskEngine.js';

const REFERENCE_DATE = '2026-12-09';

function makeIssue(overrides = {}) {
  return {
    id: '10001',
    key: 'PROJ-101',
    summary: 'Implement auth token refresh',
    status: 'In Progress',
    statusCategory: 'indeterminate',
    priority: 'Medium',
    assignee: { displayName: 'Priya S' },
    dueDate: '2026-12-20',
    issueType: 'Task',
    projectKey: 'PROJ',
    resolution: null,
    fixVersions: [],
    issueLinks: [],
    issueUrl: 'https://example.atlassian.net/browse/PROJ-101',
    ...overrides,
  };
}

test('Rule 1 (OVERDUE_ISSUE): flags unresolved issue with dueDate earlier than reference date', () => {
  const overdue = makeIssue({ dueDate: '2026-12-01', resolution: null });
  const risk = evaluateOverdueIssue(overdue, REFERENCE_DATE);

  assert.ok(risk);
  assert.equal(risk.id, 'OVERDUE_ISSUE:PROJ-101');
  assert.equal(risk.type, 'OVERDUE_ISSUE');
  assert.equal(risk.severity, 'HIGH');
  assert.equal(risk.issueKey, 'PROJ-101');
  assert.equal(risk.issueUrl, 'https://example.atlassian.net/browse/PROJ-101');
});

test('Rule 1 (OVERDUE_ISSUE): ignores resolved or on-time issues', () => {
  const resolvedOverdue = makeIssue({ dueDate: '2026-12-01', resolution: 'Done' });
  const dueToday = makeIssue({ dueDate: REFERENCE_DATE, resolution: null });

  assert.equal(evaluateOverdueIssue(resolvedOverdue, REFERENCE_DATE), null);
  assert.equal(evaluateOverdueIssue(dueToday, REFERENCE_DATE), null);
});

test('Rule 2 (UNASSIGNED_CRITICAL_WORK): flags unresolved High/Highest issue with no assignee', () => {
  const highUnassigned = makeIssue({ priority: 'High', assignee: null });
  const highestUnassigned = makeIssue({ key: 'PROJ-102', priority: 'Highest', assignee: null });
  const mediumUnassigned = makeIssue({ priority: 'Medium', assignee: null });
  const highAssigned = makeIssue({ priority: 'High', assignee: { displayName: 'Alex' } });

  const highRisk = evaluateUnassignedCriticalWork(highUnassigned);
  const highestRisk = evaluateUnassignedCriticalWork(highestUnassigned);

  assert.equal(highRisk.type, 'UNASSIGNED_CRITICAL_WORK');
  assert.equal(highRisk.severity, 'HIGH');
  assert.equal(highestRisk.severity, 'CRITICAL');
  assert.equal(evaluateUnassignedCriticalWork(mediumUnassigned), null);
  assert.equal(evaluateUnassignedCriticalWork(highAssigned), null);
});

test('Rule 3 (BLOCKED_WORK): flags inward "is blocked by" links and ignores outward "blocks" links', () => {
  const blockedIssue = makeIssue({
    key: 'PROJ-200',
    issueLinks: [
      {
        inwardLabel: 'is blocked by',
        outwardLabel: 'blocks',
        inwardIssue: { key: 'PROJ-199', summary: 'Upstream schema' },
        outwardIssue: null,
      },
    ],
  });

  // This issue BLOCKS another issue, so it is NOT itself blocked
  const blockingOtherIssue = makeIssue({
    key: 'PROJ-199',
    issueLinks: [
      {
        inwardLabel: 'is blocked by',
        outwardLabel: 'blocks',
        inwardIssue: null,
        outwardIssue: { key: 'PROJ-200', summary: 'Downstream task' },
      },
    ],
  });

  const blockedRisk = evaluateBlockedWork(blockedIssue);
  assert.ok(blockedRisk);
  assert.equal(blockedRisk.id, 'BLOCKED_WORK:PROJ-200');
  assert.equal(blockedRisk.type, 'BLOCKED_WORK');
  assert.equal(blockedRisk.severity, 'CRITICAL');
  assert.match(blockedRisk.description, /PROJ-199/);

  assert.equal(evaluateBlockedWork(blockingOtherIssue), null);
});

test('Rule 4 (INCOMPLETE_RELEASE_SCOPE): flags unresolved issues in selected release fixVersions', () => {
  const release = { id: '501', name: 'v2.4.0', releaseDate: '2026-12-15', released: false };
  const unresolvedInRelease = makeIssue({
    key: 'PROJ-301',
    fixVersions: [{ id: '501', name: 'v2.4.0' }],
  });
  const resolvedInRelease = makeIssue({
    key: 'PROJ-302',
    resolution: 'Fixed',
    statusCategory: 'done',
    fixVersions: [{ id: '501', name: 'v2.4.0' }],
  });
  const otherRelease = makeIssue({
    key: 'PROJ-303',
    fixVersions: [{ id: '999', name: 'v3.0.0' }],
  });

  const risk = evaluateIncompleteReleaseScope(unresolvedInRelease, release, REFERENCE_DATE);
  assert.ok(risk);
  assert.equal(risk.id, 'INCOMPLETE_RELEASE_SCOPE:501:PROJ-301');
  assert.equal(risk.type, 'INCOMPLETE_RELEASE_SCOPE');
  assert.equal(evaluateIncompleteReleaseScope(resolvedInRelease, release, REFERENCE_DATE), null);
  assert.equal(evaluateIncompleteReleaseScope(otherRelease, release, REFERENCE_DATE), null);
});

test('Rule 5 (MISSING_DELIVERY_DATE): flags critical unresolved issues without dueDate, ignores non-critical', () => {
  const criticalNoDate = makeIssue({ key: 'PROJ-401', priority: 'Highest', dueDate: null });
  const mediumNoDate = makeIssue({ key: 'PROJ-402', priority: 'Medium', dueDate: null });
  const criticalWithDate = makeIssue({
    key: 'PROJ-403',
    priority: 'Highest',
    dueDate: '2026-12-18',
  });

  const risk = evaluateMissingDeliveryDate(criticalNoDate);
  assert.ok(risk);
  assert.equal(risk.id, 'MISSING_DELIVERY_DATE:PROJ-401');
  assert.equal(risk.type, 'MISSING_DELIVERY_DATE');
  assert.equal(evaluateMissingDeliveryDate(mediumNoDate), null);
  assert.equal(evaluateMissingDeliveryDate(criticalWithDate), null);
});

test('analyzeIssues produces deterministic deduplicated risks and buildReleaseRisksMap groups by release', () => {
  const issue = makeIssue({
    key: 'PROJ-500',
    priority: 'Highest',
    assignee: null,
    dueDate: null,
    fixVersions: [{ id: '88', name: 'v1.0', releaseDate: '2026-12-05', released: false }],
  });

  const firstRun = analyzeIssues({ issues: [issue, issue], referenceDate: REFERENCE_DATE });
  const secondRun = analyzeIssues({ issues: [issue], referenceDate: REFERENCE_DATE });

  assert.deepEqual(
    firstRun.map((r) => r.id),
    secondRun.map((r) => r.id)
  );
  assert.equal(firstRun.length, 2); // UNASSIGNED_CRITICAL_WORK + MISSING_DELIVERY_DATE

  const byRelease = buildReleaseRisksMap({
    issues: [issue],
    releases: [{ id: '88', name: 'v1.0', releaseDate: '2026-12-05', released: false }],
    referenceDate: REFERENCE_DATE,
  });
  assert.equal(byRelease['88'].length, 1);
  assert.equal(byRelease['88'][0].type, 'INCOMPLETE_RELEASE_SCOPE');
});
