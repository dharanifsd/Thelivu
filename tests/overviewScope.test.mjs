import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOverviewScopeSummary } from '../static/main-custom-ui/src/utils/overviewScope.js';

test('buildOverviewScopeSummary reports live readiness, resolved/total counts, and TWG availability accurately', () => {
  const summary = buildOverviewScopeSummary({
    selectedProject: { key: 'TDE', name: 'THELIVU Demo Engineering' },
    selectedReleaseId: '10001',
    selectedReleaseObj: { id: '10001', name: 'v1.0.0', releaseDate: '2026-12-30' },
    releaseCards: [
      { id: '10001', name: 'v1.0.0', status: 'At Risk', archived: false, released: false },
    ],
    scopedIssues: [
      { key: 'TDE-1', statusCategory: 'Done', resolution: 'Done' },
      { key: 'TDE-2', statusCategory: 'In Progress', resolution: null },
      { key: 'TDE-3', statusCategory: 'To Do', resolution: null },
    ],
    issuesLoading: false,
    issuesError: null,
    releasesLoading: false,
    releasesError: null,
    contextGraph: { availability: { status: 'AVAILABLE' } },
    contextGraphLoading: false,
    contextGraphError: null,
  });

  assert.equal(summary.projectLabel, 'TDE — THELIVU Demo Engineering');
  assert.equal(summary.releaseLabel, 'v1.0.0');
  assert.equal(summary.releaseMeta, 'Target date: 2026-12-30');
  assert.equal(summary.readinessLabel, 'At Risk');
  assert.equal(summary.readinessTone, 'At Risk');
  assert.equal(summary.issueProgressValue, '1 / 3');
  assert.equal(summary.issueProgressDetail, '2 unresolved in active scope');
  assert.equal(summary.twgLabel, 'LIVE TEAMWORK GRAPH');
});

test('buildOverviewScopeSummary never reports false zero issue counts or Ready status when Jira APIs fail', () => {
  const summary = buildOverviewScopeSummary({
    selectedProject: { key: 'TDE', name: 'THELIVU Demo Engineering' },
    selectedReleaseId: 'all',
    selectedReleaseObj: null,
    releaseCards: [],
    scopedIssues: [],
    issuesLoading: false,
    issuesError: { code: 'PERMISSION_DENIED', message: '403 Forbidden' },
    releasesLoading: false,
    releasesError: null,
    contextGraph: null,
    contextGraphLoading: false,
    contextGraphError: { code: 'API_UNAVAILABLE', message: 'TWG down' },
  });

  assert.equal(summary.readinessLabel, 'Data Unavailable');
  assert.equal(summary.readinessTone, 'Blocked');
  assert.equal(summary.issueProgressValue, '—');
  assert.equal(summary.issueProgressDetail, 'Issue data unavailable');
  assert.equal(summary.twgLabel, 'TEAMWORK GRAPH UNAVAILABLE');
});

test('buildOverviewScopeSummary summarizes All Releases when blocked release exists and preserves PARTIAL graph status', () => {
  const summary = buildOverviewScopeSummary({
    selectedProject: { key: 'KAN', name: 'Kanban Project' },
    selectedReleaseId: 'all',
    selectedReleaseObj: null,
    releaseCards: [
      { id: '1', name: 'v1.0', status: 'Ready', archived: false, released: false },
      { id: '2', name: 'v1.1', status: 'Blocked', archived: false, released: false },
    ],
    scopedIssues: [{ key: 'KAN-1', statusCategory: 'Done', resolution: 'Fixed' }],
    issuesLoading: false,
    issuesError: null,
    releasesLoading: false,
    releasesError: null,
    contextGraph: { availability: { status: 'PARTIAL' } },
    contextGraphLoading: false,
    contextGraphError: null,
  });

  assert.equal(summary.releaseLabel, 'All Project Releases');
  assert.equal(summary.releaseMeta, '2 release(s) in project');
  assert.equal(summary.readinessLabel, 'Blocked Releases Present');
  assert.equal(summary.readinessTone, 'Blocked');
  assert.equal(summary.issueProgressValue, '1 / 1');
  assert.equal(summary.twgLabel, 'PARTIAL GRAPH DATA');
});
