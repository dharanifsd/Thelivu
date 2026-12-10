/**
 * Conceptual Organizational Context node definitions.
 * Teamwork Graph integration is planned for a future phase and is not active in Phase 2.
 */
export const ORGANIZATIONAL_CONTEXT_NODES = [
  {
    id: 'goals',
    name: 'Goals',
    description: 'Strategic delivery objectives and quarterly release targets.',
    relationshipHint: 'Links to Projects & Releases',
  },
  {
    id: 'projects',
    name: 'Projects',
    description: 'Jira software projects, release trains, and delivery containers.',
    relationshipHint: 'Aggregates Work Items & Risks',
  },
  {
    id: 'work-items',
    name: 'Work Items',
    description: 'Epics, stories, bugs, and release blockers tracked in Jira.',
    relationshipHint: 'Signals Readiness & Blockers',
  },
  {
    id: 'people',
    name: 'People',
    description: 'Issue owners, release captains, and cross-team reviewers.',
    relationshipHint: 'Identifies Ownership & Bottlenecks',
  },
  {
    id: 'decisions',
    name: 'Decisions',
    description: 'Architecture, scope, and go/no-go release decisions.',
    relationshipHint: 'Resolves Ambiguity Before Cut',
  },
  {
    id: 'dependencies',
    name: 'Dependencies',
    description: 'Cross-project issue links and upstream/downstream handoffs.',
    relationshipHint: 'Detects Cascading Release Delays',
  },
];
