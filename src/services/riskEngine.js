/**
 * THELIVU Deterministic Risk Detection Engine (Phase 2)
 *
 * Evaluates normalized Jira issues and releases using deterministic rules only.
 * No LLM / AI inference is performed in this phase.
 *
 * Implemented Rules:
 * 1. OVERDUE_ISSUE            — Unresolved issue with dueDate earlier than today.
 * 2. UNASSIGNED_CRITICAL_WORK — Unresolved issue with High/Highest priority and no assignee.
 * 3. BLOCKED_WORK             — Unresolved issue blocked by another issue via Jira issue links.
 * 4. INCOMPLETE_RELEASE_SCOPE — Unresolved issue associated with a selected release via fixVersions.
 * 5. MISSING_DELIVERY_DATE    — Critical unresolved issue missing a dueDate.
 */

const HIGH_OR_HIGHEST_PRIORITIES = new Set(['high', 'highest']);
const CRITICAL_PRIORITIES = new Set(['highest', 'critical', 'blocker']);

// Jira inward link descriptions indicating the current issue IS BLOCKED BY the linked issue
const INWARD_BLOCKED_LABELS = ['is blocked by', 'blocked by', 'depends on'];
// Outward labels only qualify if a custom link type reverses direction
const OUTWARD_BLOCKED_LABELS = ['is blocked by', 'blocked by'];

/**
 * Returns today's date as `YYYY-MM-DD` in UTC (or formats a provided reference Date/string).
 */
export function getReferenceDateString(referenceDate = new Date()) {
  if (typeof referenceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)) {
    return referenceDate;
  }
  const dateObj = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  return dateObj.toISOString().slice(0, 10);
}

/**
 * Determines whether an issue is unresolved using both Jira `resolution` and `statusCategory`.
 */
export function isIssueUnresolved(issue) {
  if (!issue) {
    return false;
  }
  if (issue.resolution !== null && issue.resolution !== undefined && issue.resolution !== '') {
    return false;
  }
  if (
    typeof issue.statusCategory === 'string' &&
    issue.statusCategory.toLowerCase() === 'done'
  ) {
    return false;
  }
  return true;
}

function buildRiskRecord({
  id,
  type,
  title,
  description,
  severity,
  issue,
  recommendedAction,
}) {
  return {
    id,
    type,
    title,
    description,
    severity,
    issueKey: issue.key,
    issueSummary: issue.summary || '',
    issueUrl: issue.issueUrl || null,
    projectKey: issue.projectKey || null,
    recommendedAction,
  };
}

/**
 * Rule 1: Overdue unresolved work (OVERDUE_ISSUE)
 * Condition: Unresolved issue has a dueDate strictly earlier than current date.
 */
export function evaluateOverdueIssue(issue, referenceDate) {
  if (!isIssueUnresolved(issue) || !issue.dueDate) {
    return null;
  }

  const today = getReferenceDateString(referenceDate);
  const due = String(issue.dueDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due >= today) {
    return null;
  }

  return buildRiskRecord({
    id: `OVERDUE_ISSUE:${issue.key}`,
    type: 'OVERDUE_ISSUE',
    title: 'Overdue issue',
    description: `Due date (${due}) has passed and the issue remains unresolved.`,
    severity: 'HIGH',
    issue,
    recommendedAction: 'Review the issue and confirm its revised delivery date.',
  });
}

/**
 * Rule 2: Unassigned high-priority work (UNASSIGNED_CRITICAL_WORK)
 * Condition: Unresolved issue has High or Highest priority and no assignee.
 */
export function evaluateUnassignedCriticalWork(issue) {
  if (!isIssueUnresolved(issue)) {
    return null;
  }

  const priority = typeof issue.priority === 'string' ? issue.priority.trim().toLowerCase() : '';
  const hasAssignee = Boolean(issue.assignee && issue.assignee.displayName);

  if (!HIGH_OR_HIGHEST_PRIORITIES.has(priority) || hasAssignee) {
    return null;
  }

  const isHighest = priority === 'highest';
  return buildRiskRecord({
    id: `UNASSIGNED_CRITICAL_WORK:${issue.key}`,
    type: 'UNASSIGNED_CRITICAL_WORK',
    title: 'Unassigned high-priority work',
    description: `${issue.priority} priority issue is unresolved and currently has no assignee.`,
    severity: isHighest ? 'CRITICAL' : 'HIGH',
    issue,
    recommendedAction: 'Assign an owner immediately to prevent delivery slippage.',
  });
}

/**
 * Inspects Jira issueLinks and returns blocker keys ONLY when the link direction
 * indicates another issue blocks `issue` (never when `issue` blocks another issue).
 */
export function extractBlockingIssueKeys(issue) {
  const links = Array.isArray(issue?.issueLinks) ? issue.issueLinks : [];
  const blockers = [];

  for (const link of links) {
    if (!link) {
      continue;
    }

    const inwardDesc = String(link.inwardLabel || link.type?.inward || '')
      .trim()
      .toLowerCase();
    const outwardDesc = String(link.outwardLabel || link.type?.outward || '')
      .trim()
      .toLowerCase();

    // Case A: Standard Jira "Blocks" link where `inwardIssue` blocks the current issue
    // (current issue "is blocked by" inwardIssue).
    if (link.inwardIssue?.key && INWARD_BLOCKED_LABELS.some((label) => inwardDesc.includes(label))) {
      blockers.push(link.inwardIssue.key);
      continue;
    }

    // Case B: Custom reversed link where `outwardLabel` explicitly states this issue is blocked by outwardIssue
    if (
      link.outwardIssue?.key &&
      OUTWARD_BLOCKED_LABELS.some((label) => outwardDesc.includes(label))
    ) {
      blockers.push(link.outwardIssue.key);
    }
  }

  return Array.from(new Set(blockers));
}

/**
 * Rule 3: Blocked work (BLOCKED_WORK)
 * Condition: Unresolved issue has an issue link indicating another issue blocks it.
 */
export function evaluateBlockedWork(issue) {
  if (!isIssueUnresolved(issue)) {
    return null;
  }

  const blockerKeys = extractBlockingIssueKeys(issue);
  if (blockerKeys.length === 0) {
    return null;
  }

  return buildRiskRecord({
    id: `BLOCKED_WORK:${issue.key}`,
    type: 'BLOCKED_WORK',
    title: 'Blocked work',
    description: `Unresolved issue is blocked by ${blockerKeys.join(', ')}.`,
    severity: 'CRITICAL',
    issue,
    recommendedAction: `Coordinate resolution of blocking issue${blockerKeys.length > 1 ? 's' : ''} (${blockerKeys.join(', ')}).`,
  });
}

/**
 * Rule 4: Incomplete release scope (INCOMPLETE_RELEASE_SCOPE)
 * Condition: A selected release contains unresolved work items associated via fixVersions.
 */
export function evaluateIncompleteReleaseScope(issue, selectedRelease, referenceDate) {
  if (!selectedRelease || !isIssueUnresolved(issue)) {
    return null;
  }

  const versions = Array.isArray(issue.fixVersions) ? issue.fixVersions : [];
  const matchesSelected = versions.some(
    (v) => String(v.id) === String(selectedRelease.id) || v.name === selectedRelease.name
  );

  if (!matchesSelected) {
    return null;
  }

  const today = getReferenceDateString(referenceDate);
  const releaseDate = selectedRelease.releaseDate
    ? String(selectedRelease.releaseDate).slice(0, 10)
    : null;
  const isNearOrPastRelease = Boolean(
    selectedRelease.released || (releaseDate && releaseDate <= today)
  );

  return buildRiskRecord({
    id: `INCOMPLETE_RELEASE_SCOPE:${selectedRelease.id}:${issue.key}`,
    type: 'INCOMPLETE_RELEASE_SCOPE',
    title: 'Incomplete release scope',
    description: `Unresolved issue is still targeted for release "${selectedRelease.name}".`,
    severity: isNearOrPastRelease ? 'HIGH' : 'MEDIUM',
    issue,
    recommendedAction: 'Confirm completion before release cut or move scope to a subsequent version.',
  });
}

/**
 * Rule 5: Missing due date (MISSING_DELIVERY_DATE)
 * Condition: A critical unresolved issue has no due date.
 * Does NOT classify non-critical issues without due dates as risks.
 */
export function evaluateMissingDeliveryDate(issue) {
  if (!isIssueUnresolved(issue) || issue.dueDate) {
    return null;
  }

  const priority = typeof issue.priority === 'string' ? issue.priority.trim().toLowerCase() : '';
  if (!CRITICAL_PRIORITIES.has(priority)) {
    return null;
  }

  return buildRiskRecord({
    id: `MISSING_DELIVERY_DATE:${issue.key}`,
    type: 'MISSING_DELIVERY_DATE',
    title: 'Missing due date',
    description: `Critical (${issue.priority}) unresolved issue does not have a target due date.`,
    severity: 'HIGH',
    issue,
    recommendedAction: 'Set a target due date with the issue owner to establish delivery predictability.',
  });
}

/**
 * Runs the core issue-level rules (Rules 1, 2, 3, 5) and optional Rule 4 if `selectedRelease`
 * is provided, deduplicating results by deterministic risk ID.
 */
export function analyzeIssues({ issues = [], selectedRelease = null, referenceDate = new Date() }) {
  const riskById = new Map();

  for (const issue of issues) {
    const candidates = [
      evaluateOverdueIssue(issue, referenceDate),
      evaluateUnassignedCriticalWork(issue),
      evaluateBlockedWork(issue),
      evaluateMissingDeliveryDate(issue),
      selectedRelease
        ? evaluateIncompleteReleaseScope(issue, selectedRelease, referenceDate)
        : null,
    ];

    for (const risk of candidates) {
      if (risk && !riskById.has(risk.id)) {
        riskById.set(risk.id, risk);
      }
    }
  }

  return Array.from(riskById.values());
}

/**
 * Pre-computes Rule 4 (`INCOMPLETE_RELEASE_SCOPE`) risks grouped by release ID for all
 * versions referenced by `issues`, avoiding duplicate Jira requests when switching releases.
 */
export function buildReleaseRisksMap({ issues = [], releases = [], referenceDate = new Date() }) {
  const byReleaseId = {};

  for (const release of releases) {
    const risksForRelease = [];
    const seen = new Set();

    for (const issue of issues) {
      const risk = evaluateIncompleteReleaseScope(issue, release, referenceDate);
      if (risk && !seen.has(risk.id)) {
        seen.add(risk.id);
        risksForRelease.push(risk);
      }
    }

    byReleaseId[String(release.id)] = risksForRelease;
  }

  return byReleaseId;
}
