import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildIssueDrawerData,
  extractIssueDescription,
  handleDrawerEscapeKey,
  resolveSelectedDrawerIssue,
} from '../static/main-custom-ui/src/utils/issueDrawerModel.js';

const SAMPLE_ISSUES = [
  {
    id: '1001',
    key: 'TDE-1',
    summary: 'Harden OAuth callback redirect handling',
    issueType: 'Bug',
    status: 'In Progress',
    statusCategory: 'indeterminate',
    priority: 'Highest',
    assignee: { displayName: 'Priya S' },
    dueDate: '2026-12-01',
    fixVersions: [{ id: '10', name: 'v1.0.0' }],
    description: 'Redirect validation rejects valid tenant callbacks.',
    issueUrl: 'https://dharanikaurcm.atlassian.net/browse/TDE-1',
    issueLinks: [
      {
        id: 'lnk-1',
        typeName: 'Blocks',
        inwardLabel: 'is blocked by',
        inwardIssue: { key: 'TDE-9', summary: 'Auth gateway config' },
      },
    ],
  },
  {
    id: '1002',
    key: 'TDE-2',
    summary: 'Document webhook retry policy',
    issueType: 'Task',
    status: 'To Do',
    statusCategory: 'new',
    priority: 'High',
    assignee: null, // Unassigned
    dueDate: null,
    fixVersions: [],
    // Missing description
    issueUrl: null,
  },
  {
    id: '1003',
    key: 'TDE-3',
    summary: 'Confirm smoke test suite passes',
    issueType: 'Story',
    status: 'Done',
    statusCategory: 'done',
    priority: 'Low',
    assignee: { displayName: 'Arjun R' },
    dueDate: '2026-12-18',
    fixVersions: [{ id: '10', name: 'v1.0.0' }],
    description: {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'All regression checks green.' }] },
      ],
    },
    issueUrl: 'https://dharanikaurcm.atlassian.net/browse/TDE-3',
  },
];

const SAMPLE_RISKS = [
  {
    id: 'OVERDUE_ISSUE:TDE-1',
    type: 'OVERDUE_ISSUE',
    title: 'Overdue issue',
    description: 'The issue has passed its due date and remains unresolved.',
    severity: 'HIGH',
    issueKey: 'TDE-1',
    recommendedAction: 'Confirm revised delivery date with Priya S.',
  },
  {
    id: 'UNASSIGNED_CRITICAL_WORK:TDE-2',
    type: 'UNASSIGNED_CRITICAL_WORK',
    title: 'Unassigned critical work',
    description: 'High-priority unresolved issue has no assigned owner.',
    severity: 'CRITICAL',
    issueKey: 'TDE-2',
    recommendedAction: 'Assign an owner to TDE-2.',
  },
];

const SAMPLE_CONTEXT_GRAPH = {
  availability: { status: 'AVAILABLE', reason: null },
  issueEnrichments: [
    {
      issueKey: 'TDE-1',
      assigneeNodeId: 'user:priya',
    },
    {
      issueKey: 'TDE-3',
      assigneeNodeId: 'user:arjun',
    },
  ],
  assigneeProfiles: [
    {
      assigneeNodeId: 'user:priya',
      displayName: 'Priya S',
      teamQueryStatus: 'AVAILABLE',
      workItemsQueryStatus: 'AVAILABLE',
      teams: [{ id: 'team-1', displayName: 'Core Platform' }],
      assignedWorkItems: [
        { id: 'wi-9', key: 'PAY-9', isOtherProject: true, isActive: true },
      ],
      workload: {
        totalAssigned: 4,
        activeAssigned: 3,
        otherProjectAssigned: 1,
        otherProjectActive: 1,
        isComplete: true,
        paginationLimited: false,
      },
    },
    {
      assigneeNodeId: 'user:arjun',
      displayName: 'Arjun R',
      teamQueryStatus: 'UNAVAILABLE',
      workItemsQueryStatus: 'GRAPHQL_ERROR',
      teamQueryError: 'Team query unavailable',
      workItemsQueryError: 'Field at /edges[0]/node returned null',
      teams: [],
      assignedWorkItems: [],
      workload: {
        totalAssigned: null,
        activeAssigned: null,
        otherProjectAssigned: null,
        otherProjectActive: null,
        isComplete: false,
        unavailable: true,
      },
    },
  ],
  contextInsights: [
    {
      id: 'CROSS_PROJECT_WORKLOAD:TDE-1',
      type: 'CROSS_PROJECT_WORKLOAD',
      title: 'Competing cross-project workload detected',
      description: 'Priya S has 1 active item in PAY.',
      affectedIssueKeys: ['TDE-1'],
      source: 'JIRA_REST + TEAMWORK_GRAPH',
      recommendation: 'Review competing work with Core Platform.',
    },
  ],
};

test('Issue selection, drawer opening, and closing via Escape work reliably', () => {
  // Closed when selectedIssueKey is null
  assert.equal(resolveSelectedDrawerIssue(SAMPLE_ISSUES, null), null);
  assert.equal(buildIssueDrawerData({ issue: null }), null);

  // Open TDE-1
  const firstSelected = resolveSelectedDrawerIssue(SAMPLE_ISSUES, 'TDE-1');
  assert.equal(firstSelected.key, 'TDE-1');

  // Switch selection to TDE-2 without clearing issues list
  const secondSelected = resolveSelectedDrawerIssue(SAMPLE_ISSUES, 'TDE-2');
  assert.equal(secondSelected.key, 'TDE-2');

  // Escape closes drawer; non-Escape keys do not
  let closed = false;
  let prevented = false;
  handleDrawerEscapeKey(
    { key: 'Enter', preventDefault: () => { prevented = true; } },
    () => { closed = true; }
  );
  assert.equal(closed, false);
  assert.equal(prevented, false);

  handleDrawerEscapeKey(
    { key: 'Escape', preventDefault: () => { prevented = true; } },
    () => { closed = true; }
  );
  assert.equal(closed, true);
  assert.equal(prevented, true);
});

test('Drawer populates Jira fields, ADF/string descriptions, deterministic risk findings, and Teamwork Graph context', () => {
  const issue = resolveSelectedDrawerIssue(SAMPLE_ISSUES, 'TDE-1');
  const data = buildIssueDrawerData({
    issue,
    risks: SAMPLE_RISKS,
    contextGraph: SAMPLE_CONTEXT_GRAPH,
    siteUrl: 'https://dharanikaurcm.atlassian.net',
  });

  assert.equal(data.issue.key, 'TDE-1');
  assert.equal(data.issue.issueType, 'Bug');
  assert.equal(data.issue.priority, 'Highest');
  assert.equal(data.issue.assigneeDisplayName, 'Priya S');
  assert.equal(data.issue.dueDate, '2026-12-01');
  assert.equal(data.issue.fixVersions[0].name, 'v1.0.0');
  assert.equal(data.issue.description, 'Redirect validation rejects valid tenant callbacks.');
  assert.equal(data.issue.jiraBrowseUrl, 'https://dharanikaurcm.atlassian.net/browse/TDE-1');

  // Risk intelligence populated
  assert.equal(data.risks.length, 1);
  assert.equal(data.risks[0].severity, 'HIGH');
  assert.equal(data.risks[0].categoryLabel, 'Schedule');
  assert.equal(data.risks[0].source, 'JIRA_REST');

  // Organizational context populated
  assert.equal(data.orgContext.state, 'RESOLVED');
  assert.equal(data.orgContext.graphStatus, 'AVAILABLE');
  assert.equal(data.orgContext.teams[0].displayName, 'Core Platform');
  assert.equal(data.orgContext.workload.otherProjectActive, 1);
  assert.equal(data.orgContext.otherProjectWorkItems[0].key, 'PAY-9');
  assert.equal(data.orgContext.insights.length, 1);
});

test('Drawer handles missing description, missing assignee, zero risk findings, and unavailable Teamwork Graph without fabricating data', () => {
  // Missing description & missing assignee (TDE-2)
  const unassignedIssue = resolveSelectedDrawerIssue(SAMPLE_ISSUES, 'TDE-2');
  const tde2Data = buildIssueDrawerData({
    issue: unassignedIssue,
    risks: SAMPLE_RISKS,
    contextGraph: SAMPLE_CONTEXT_GRAPH,
    siteUrl: 'https://dharanikaurcm.atlassian.net',
  });

  assert.equal(tde2Data.issue.description, null);
  assert.equal(tde2Data.issue.assigneeDisplayName, null);
  assert.equal(tde2Data.issue.jiraBrowseUrl, 'https://dharanikaurcm.atlassian.net/browse/TDE-2');
  assert.equal(tde2Data.orgContext.state, 'UNASSIGNED');
  assert.equal(tde2Data.orgContext.workload, null);
  assert.equal(tde2Data.risks.length, 1);

  // Issue without risk findings (TDE-3), ADF description, and unavailable TWG (never false zero!)
  const cleanIssue = resolveSelectedDrawerIssue(SAMPLE_ISSUES, 'TDE-3');
  const tde3Data = buildIssueDrawerData({
    issue: cleanIssue,
    risks: SAMPLE_RISKS,
    contextGraph: SAMPLE_CONTEXT_GRAPH,
    siteUrl: 'https://dharanikaurcm.atlassian.net',
  });

  assert.equal(tde3Data.risks.length, 0);
  assert.equal(tde3Data.issue.description, 'All regression checks green.');
  assert.equal(tde3Data.orgContext.teamStatus, 'UNAVAILABLE');
  assert.equal(tde3Data.orgContext.workload.unavailable, true);
  assert.equal(tde3Data.orgContext.workload.totalAssigned, null);

  // Plain extraction check on null/empty descriptions
  assert.equal(extractIssueDescription('   '), null);
  assert.equal(extractIssueDescription(null), null);

  // Loading & Error states for Teamwork Graph context
  const loadingData = buildIssueDrawerData({
    issue: cleanIssue,
    risks: [],
    contextGraph: null,
    contextGraphLoading: true,
  });
  assert.equal(loadingData.orgContext.state, 'LOADING');

  const errorData = buildIssueDrawerData({
    issue: cleanIssue,
    risks: [],
    contextGraph: null,
    contextGraphError: { code: 'API_UNAVAILABLE', message: 'TWG down' },
  });
  assert.equal(errorData.orgContext.state, 'ERROR');
  assert.equal(errorData.orgContext.graphStatus, 'UNAVAILABLE');
});

test('IssueTable and IssueDetailsDrawer wire click-to-open, Open in Jira, scroll lock, and empty-risk copy cleanly', () => {
  const tableSrc = fs.readFileSync(
    path.resolve('static/main-custom-ui/src/components/IssueTable.jsx'),
    'utf8'
  );
  const drawerSrc = fs.readFileSync(
    path.resolve('static/main-custom-ui/src/components/IssueDetailsDrawer.jsx'),
    'utf8'
  );

  assert.match(tableSrc, /onSelectIssue/);
  assert.match(tableSrc, /event\.stopPropagation\(\)/);
  assert.match(tableSrc, /tl-table__row--clickable/);
  assert.match(drawerSrc, /No deterministic risks detected for this issue\./);
  assert.match(drawerSrc, /Open in Jira/);
  assert.match(drawerSrc, /document\.body\.style\.overflow = 'hidden'/);
  assert.match(drawerSrc, /handleDrawerEscapeKey/);
});
