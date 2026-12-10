/**
 * THELIVU (தெளிவு) Phase 1 Demonstration Data
 *
 * IMPORTANT:
 * All records in this file are strictly demonstration placeholders.
 * They do NOT represent live Jira issues, projects, or Teamwork Graph data.
 * Live Atlassian integration will be introduced in subsequent phases.
 */

export const DEMO_BANNER_TEXT = 'DEMO DATA — Live Atlassian integration pending.';

export const DEMO_PROJECTS = [
  {
    id: 'all',
    key: 'ALL',
    name: 'All Demo Projects',
    leadRole: 'Portfolio View',
    activeRelease: '3 tracked releases',
    readinessSummary: '1 Ready, 1 At Risk, 1 Blocked',
  },
  {
    id: 'CORE',
    key: 'CORE',
    name: 'Core Platform Services',
    leadRole: 'Platform Engineering',
    activeRelease: 'v2.14 Platform Auth',
    readinessSummary: 'Ready for release window',
  },
  {
    id: 'PAY',
    key: 'PAY',
    name: 'Checkout & Billing',
    leadRole: 'Payments Squad',
    activeRelease: 'v3.2 Billing Engine',
    readinessSummary: 'At Risk — pending sign-off',
  },
  {
    id: 'MOB',
    key: 'MOB',
    name: 'Mobile Experience',
    leadRole: 'Mobile Delivery',
    activeRelease: 'v4.0 Offline Sync',
    readinessSummary: 'Blocked — dependency unresolved',
  },
  {
    id: 'DATA',
    key: 'DATA',
    name: 'Analytics Pipeline',
    leadRole: 'Data Infrastructure',
    activeRelease: 'v1.9 Telemetry Export',
    readinessSummary: 'No release scheduled',
  },
];

export const DEMO_RELEASES = [
  {
    id: 'rel-core-214',
    releaseName: 'v2.14 Platform Auth',
    projectKey: 'CORE',
    projectName: 'Core Platform Services',
    targetDate: '2026-12-18',
    status: 'Ready',
    openRiskCount: 1,
    summary:
      'Demonstration record: All release gates, regression checks, and security reviews are green with one low-severity monitoring follow-up.',
    checklist: [
      { label: 'Integration test suite passed (Demo)', state: 'Complete' },
      { label: 'API contract review approved (Demo)', state: 'Complete' },
      { label: 'Rollback runbook verified (Demo)', state: 'Complete' },
    ],
  },
  {
    id: 'rel-pay-302',
    releaseName: 'v3.2 Billing Engine',
    projectKey: 'PAY',
    projectName: 'Checkout & Billing',
    targetDate: '2026-12-22',
    status: 'At Risk',
    openRiskCount: 3,
    summary:
      'Demonstration record: Tax-rate webhook latency and an open compliance decision threaten the scheduled freeze date.',
    checklist: [
      { label: 'Load test under peak checkout traffic (Demo)', state: 'In Progress' },
      { label: 'Finance sign-off decision logged (Demo)', state: 'Pending' },
      { label: 'Database migration dry-run (Demo)', state: 'Complete' },
    ],
  },
  {
    id: 'rel-mob-400',
    releaseName: 'v4.0 Offline Sync',
    projectKey: 'MOB',
    projectName: 'Mobile Experience',
    targetDate: '2026-12-15',
    status: 'Blocked',
    openRiskCount: 4,
    summary:
      'Demonstration record: Blocked on upstream Core token-refresh schema change and unresolved crash triage on iOS.',
    checklist: [
      { label: 'Upstream CORE-412 schema merged (Demo)', state: 'Blocked' },
      { label: 'iOS background sync crash resolved (Demo)', state: 'Blocked' },
      { label: 'Release notes & QA checklist (Demo)', state: 'Complete' },
    ],
  },
];

export const DEMO_RISKS = [
  {
    id: 'risk-01',
    projectKey: 'MOB',
    risk: 'Upstream token-refresh API schema not yet frozen',
    detail: 'Sample dependency risk between Mobile Sync and Core Auth.',
    category: 'Dependency',
    relatedIssue: 'MOB-142',
    severity: 'Critical',
    status: 'Blocked',
    recommendedAction: 'Confirm schema freeze date with Core Platform lead before code cut.',
  },
  {
    id: 'risk-02',
    projectKey: 'PAY',
    risk: 'Unresolved compliance decision on EU invoice rounding',
    detail: 'Sample decision bottleneck awaiting architecture & legal alignment.',
    category: 'Decision Gap',
    relatedIssue: 'PAY-309',
    severity: 'High',
    status: 'Open',
    recommendedAction: 'Schedule 15-minute sign-off review with Finance & Billing owners.',
  },
  {
    id: 'risk-03',
    projectKey: 'PAY',
    risk: 'Webhook retry queue spikes above SLA in staging',
    detail: 'Sample operational readiness warning observed in demo scenario.',
    category: 'Performance',
    relatedIssue: 'PAY-318',
    severity: 'High',
    status: 'Mitigating',
    recommendedAction: 'Cap exponential backoff batch size and re-run staging soak test.',
  },
  {
    id: 'risk-04',
    projectKey: 'MOB',
    risk: 'Single reviewer bottleneck on native storage module',
    detail: 'Sample people/capacity risk across holiday coverage.',
    category: 'Capacity',
    relatedIssue: 'MOB-155',
    severity: 'Medium',
    status: 'Open',
    recommendedAction: 'Assign secondary code owner to unblock PR review queue.',
  },
  {
    id: 'risk-05',
    projectKey: 'CORE',
    risk: 'Audit log retention dashboard label mismatch',
    detail: 'Sample low-impact release hygiene item.',
    category: 'Scope Drift',
    relatedIssue: 'CORE-428',
    severity: 'Low',
    status: 'Monitoring',
    recommendedAction: 'Bundle documentation fix into post-release patch.',
  },
];

/**
 * Conceptual Organizational Context node types for Phase 1.
 * Explicitly marked as placeholders until Teamwork Graph / Jira APIs are integrated.
 */
export const ORGANIZATIONAL_CONTEXT_NODES = [
  {
    id: 'goals',
    name: 'Goals',
    status: 'Conceptual Placeholder',
    description: 'Strategic delivery objectives and quarterly release targets.',
    relationshipHint: 'Links to Projects & Releases',
  },
  {
    id: 'projects',
    name: 'Projects',
    status: 'Conceptual Placeholder',
    description: 'Jira software projects, release trains, and delivery containers.',
    relationshipHint: 'Aggregates Work Items & Risks',
  },
  {
    id: 'work-items',
    name: 'Work Items',
    status: 'Conceptual Placeholder',
    description: 'Epics, stories, bugs, and release blockers tracked in Jira.',
    relationshipHint: 'Signals Readiness & Blockers',
  },
  {
    id: 'people',
    name: 'People',
    status: 'Conceptual Placeholder',
    description: 'Issue owners, release captains, and cross-team reviewers.',
    relationshipHint: 'Identifies Ownership & Bottlenecks',
  },
  {
    id: 'decisions',
    name: 'Decisions',
    status: 'Conceptual Placeholder',
    description: 'Architecture, scope, and go/no-go release decisions.',
    relationshipHint: 'Resolves Ambiguity Before Cut',
  },
  {
    id: 'dependencies',
    name: 'Dependencies',
    status: 'Conceptual Placeholder',
    description: 'Cross-project issue links and upstream/downstream handoffs.',
    relationshipHint: 'Detects Cascading Release Delays',
  },
];

/**
 * Compact demonstration context shown inside the Jira Issue Panel
 * alongside live Jira labels returned by the existing resolver.
 */
export const DEMO_ISSUE_CONTEXT = {
  targetRelease: 'v3.2 Billing Engine (Demo)',
  readinessStatus: 'At Risk',
  riskScoreLabel: 'Medium-High (Demo)',
  linkedSignals: ['Dependency: CORE-412', 'Decision: Pending Sign-off'],
};

/**
 * Computes the 4 overview metrics from the filtered demonstration datasets
 * so that project selection and search stay internally consistent.
 */
export function computeDemoMetrics(selectedProjectKey, releases, risks) {
  const analysedProjects =
    selectedProjectKey === 'all'
      ? DEMO_PROJECTS.filter((project) => project.id !== 'all').length
      : 1;

  const openRisks = risks.filter((risk) => risk.status !== 'Resolved').length;
  const criticalBlockers = risks.filter(
    (risk) => risk.severity === 'Critical' || risk.status === 'Blocked'
  ).length;
  const releasesAtRisk = releases.filter(
    (release) => release.status === 'At Risk' || release.status === 'Blocked'
  ).length;

  return [
    {
      id: 'projects-analysed',
      label: 'Projects Analysed',
      value: analysedProjects,
      caption: 'Demo portfolio scope',
    },
    {
      id: 'open-risks',
      label: 'Open Risks',
      value: openRisks,
      caption: 'Across tracked demo items',
    },
    {
      id: 'critical-blockers',
      label: 'Critical Blockers',
      value: criticalBlockers,
      caption: 'Immediate attention (Demo)',
    },
    {
      id: 'releases-at-risk',
      label: 'Releases At Risk',
      value: releasesAtRisk,
      caption: 'At Risk or Blocked (Demo)',
    },
  ];
}
