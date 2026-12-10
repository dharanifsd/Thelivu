/**
 * THELIVU Context-Aware Release Intelligence Service (Phase 3D)
 *
 * Synthesizes verified Jira REST issue data (`JIRA_REST`) with verified Teamwork Graph
 * context (`TEAMWORK_GRAPH`) into deterministic, evidence-backed release insights.
 *
 * Rules implemented (separate from the 5 Phase 2 Jira risk rules in `riskEngine.js`):
 * A. CROSS_PROJECT_WORKLOAD    — Unresolved assigned release issue whose assignee has
 *                                active assigned Jira work items in other projects.
 * B. TEAM_OWNERSHIP_VISIBILITY — Critical/High unresolved assigned release issue where
 *                                a successful Teamwork Graph query returns no team.
 * C. TEAM_CONCENTRATION        — Multiple Critical/High unresolved release issues
 *                                assigned to members of the same verified Atlassian Team.
 *
 * Guarantees:
 * - Never invents workload thresholds, overload labels, confidence scores, or arbitrary risk scores.
 * - Never treats unavailable/failed/incomplete graph queries as "no team" or "zero workload".
 * - Deduplicates source issues by key and deduplicates insights by deterministic ID.
 */

import { isIssueUnresolved } from './riskEngine.js';

const HIGH_OR_CRITICAL_PRIORITIES = new Set(['high', 'highest', 'critical', 'blocker']);

function isHighOrCriticalPriority(priority) {
  if (typeof priority !== 'string') {
    return false;
  }
  return HIGH_OR_CRITICAL_PRIORITIES.has(priority.trim().toLowerCase());
}

/**
 * Deduplicates issues by `key` so repeated issue records are never counted twice.
 */
function deduplicateIssuesByKey(issues) {
  const byKey = new Map();
  for (const issue of Array.isArray(issues) ? issues : []) {
    if (issue && issue.key && !byKey.has(issue.key)) {
      byKey.set(issue.key, issue);
    }
  }
  return Array.from(byKey.values());
}

/**
 * Evaluates Rule A: CROSS_PROJECT_WORKLOAD
 * Condition: Unresolved assigned release issue whose assignee has confirmed active
 * assigned work items in other projects in Teamwork Graph.
 */
export function evaluateCrossProjectWorkloadInsights({ issues, profileByKey }) {
  const insights = [];

  for (const issue of issues) {
    if (!isIssueUnresolved(issue) || !issue.assignee?.displayName) {
      continue;
    }

    const enrichment = profileByKey.issueEnrichmentByKey.get(issue.key);
    const profile = enrichment?.profile || null;
    if (!profile) {
      continue;
    }

    // Only evaluate when the Teamwork Graph work-items query succeeded (AVAILABLE or PARTIAL)
    if (
      profile.workItemsQueryStatus !== 'AVAILABLE' &&
      profile.workItemsQueryStatus !== 'PARTIAL'
    ) {
      continue;
    }

    const workload = profile.workload || {};
    const otherProjectActive = Number(workload.otherProjectActive || 0);
    if (workload.unavailable || otherProjectActive <= 0) {
      continue;
    }

    const otherProjectKeys = (Array.isArray(profile.assignedWorkItems)
      ? profile.assignedWorkItems
      : []
    )
      .filter((item) => item.isOtherProject && item.isActive && item.key)
      .map((item) => item.key);

    const teamNames = (Array.isArray(profile.teams) ? profile.teams : []).map(
      (team) => team.displayName
    );
    const primaryTeam = teamNames[0] || null;
    const assigneeName = profile.displayName || issue.assignee.displayName;

    insights.push({
      id: `CROSS_PROJECT_WORKLOAD:${issue.key}`,
      type: 'CROSS_PROJECT_WORKLOAD',
      classification: 'SIGNAL',
      severity: null,
      title: 'Competing cross-project workload detected',
      description: `Competing cross-project workload detected. ${assigneeName} has ${otherProjectActive} active assigned Jira work item${otherProjectActive === 1 ? '' : 's'} in other projects alongside ${issue.key}.`,
      evidence: {
        issueKey: issue.key,
        issueUrl: issue.issueUrl || null,
        assigneeDisplayName: assigneeName,
        teamNames,
        otherProjectActiveCount: otherProjectActive,
        otherProjectTotalCount: Number(workload.otherProjectAssigned || otherProjectActive),
        otherProjectIssueKeys: otherProjectKeys.slice(0, 6),
        isComplete: Boolean(workload.isComplete),
        paginationLimited: Boolean(workload.paginationLimited),
        evidenceSources: ['JIRA_REST', 'TEAMWORK_GRAPH'],
      },
      affectedIssueKeys: [issue.key],
      relatedUsers: [assigneeName],
      relatedTeams: (Array.isArray(profile.teams) ? profile.teams : []).map((t) => ({
        id: t.id,
        displayName: t.displayName,
      })),
      source: 'JIRA_REST + TEAMWORK_GRAPH',
      recommendation: primaryTeam
        ? `Review competing cross-project work on ${issue.key} with ${assigneeName} and ${primaryTeam}.`
        : `Review competing cross-project work on ${issue.key} with ${assigneeName}.`,
    });
  }

  return insights;
}

/**
 * Evaluates Rule B: TEAM_OWNERSHIP_VISIBILITY
 * Condition: Critical or High-priority unresolved release issue has an assignee,
 * AND a complete, successful Teamwork Graph team query returned zero accessible teams.
 * Never generated if graph access failed, scopes are missing, or data is incomplete.
 */
export function evaluateTeamOwnershipVisibilityInsights({ issues, graphStatus, profileByKey }) {
  if (graphStatus === 'UNAVAILABLE' || graphStatus === 'NOT_CONFIGURED') {
    return [];
  }

  const insights = [];

  for (const issue of issues) {
    if (
      !isIssueUnresolved(issue) ||
      !isHighOrCriticalPriority(issue.priority) ||
      !issue.assignee?.displayName
    ) {
      continue;
    }

    const enrichment = profileByKey.issueEnrichmentByKey.get(issue.key);
    const profile = enrichment?.profile || null;
    if (!profile) {
      continue;
    }

    // Strict guard: only emit when team membership query completed cleanly (`AVAILABLE`)
    if (profile.teamQueryStatus !== 'AVAILABLE') {
      continue;
    }

    const teams = Array.isArray(profile.teams) ? profile.teams : [];
    if (teams.length > 0) {
      continue;
    }

    const assigneeName = profile.displayName || issue.assignee.displayName;

    insights.push({
      id: `TEAM_OWNERSHIP_VISIBILITY:${issue.key}`,
      type: 'TEAM_OWNERSHIP_VISIBILITY',
      classification: 'VISIBILITY_GAP',
      severity: 'MEDIUM',
      title: 'Team ownership relationship not found in accessible Teamwork Graph data',
      description: `Team ownership relationship not found in accessible Teamwork Graph data for ${issue.priority}-priority issue ${issue.key} assigned to ${assigneeName}.`,
      evidence: {
        issueKey: issue.key,
        issueUrl: issue.issueUrl || null,
        priority: issue.priority,
        assigneeDisplayName: assigneeName,
        teamQueryStatus: profile.teamQueryStatus,
        teamsReturnedCount: 0,
        evidenceSources: ['JIRA_REST', 'TEAMWORK_GRAPH'],
      },
      affectedIssueKeys: [issue.key],
      relatedUsers: [assigneeName],
      relatedTeams: [],
      source: 'JIRA_REST + TEAMWORK_GRAPH',
      recommendation: `Confirm ownership and team escalation path for ${issue.key} with ${assigneeName}.`,
    });
  }

  return insights;
}

/**
 * Evaluates Rule C: TEAM_CONCENTRATION
 * Condition: Multiple (2+) Critical or High-priority unresolved release issues
 * are assigned to people who belong to the same verified Atlassian Team.
 */
export function evaluateTeamConcentrationInsights({ issues, profileByKey }) {
  const byTeamId = new Map();

  for (const issue of issues) {
    if (
      !isIssueUnresolved(issue) ||
      !isHighOrCriticalPriority(issue.priority) ||
      !issue.assignee?.displayName
    ) {
      continue;
    }

    const enrichment = profileByKey.issueEnrichmentByKey.get(issue.key);
    const profile = enrichment?.profile || null;
    if (!profile) {
      continue;
    }

    if (profile.teamQueryStatus !== 'AVAILABLE' && profile.teamQueryStatus !== 'PARTIAL') {
      continue;
    }

    const teams = Array.isArray(profile.teams) ? profile.teams : [];
    const assigneeName = profile.displayName || issue.assignee.displayName;

    for (const team of teams) {
      if (!team || !team.id) {
        continue;
      }
      if (!byTeamId.has(team.id)) {
        byTeamId.set(team.id, {
          team,
          issuesByKey: new Map(),
          assignees: new Set(),
        });
      }
      const entry = byTeamId.get(team.id);
      if (!entry.issuesByKey.has(issue.key)) {
        entry.issuesByKey.set(issue.key, issue);
      }
      entry.assignees.add(assigneeName);
    }
  }

  const insights = [];
  for (const entry of byTeamId.values()) {
    if (entry.issuesByKey.size < 2) {
      continue;
    }

    const affectedIssues = Array.from(entry.issuesByKey.values());
    const issueKeys = affectedIssues.map((item) => item.key);
    const issueUrlsByKey = {};
    for (const item of affectedIssues) {
      if (item.issueUrl) {
        issueUrlsByKey[item.key] = item.issueUrl;
      }
    }
    const assignees = Array.from(entry.assignees);

    insights.push({
      id: `TEAM_CONCENTRATION:${entry.team.id}`,
      type: 'TEAM_CONCENTRATION',
      classification: 'CONCENTRATION',
      severity: 'HIGH',
      title: `Multiple high/critical release issues concentrated in ${entry.team.displayName}`,
      description: `${issueKeys.length} critical or high-priority unresolved release issues (${issueKeys.join(', ')}) are assigned to members of ${entry.team.displayName} (${assignees.join(', ')}).`,
      evidence: {
        teamId: entry.team.id,
        teamName: entry.team.displayName,
        affectedIssueCount: issueKeys.length,
        issueKeys,
        issueUrlsByKey,
        assignees,
        evidenceSources: ['JIRA_REST', 'TEAMWORK_GRAPH'],
      },
      affectedIssueKeys: issueKeys,
      relatedUsers: assignees,
      relatedTeams: [
        {
          id: entry.team.id,
          displayName: entry.team.displayName,
        },
      ],
      source: 'JIRA_REST + TEAMWORK_GRAPH',
      recommendation: `Review the ${issueKeys.length} blockers (${issueKeys.join(', ')}) concentrated within ${entry.team.displayName} to align delivery capacity and sequencing.`,
    });
  }

  return insights;
}

/**
 * Generates deduplicated, evidence-backed Phase 3D context insights from Jira REST issues
 * and normalized Teamwork Graph context.
 */
export function analyzeReleaseContextInsights({ issues = [], graphData = null }) {
  const uniqueIssues = deduplicateIssuesByKey(issues);
  const graphStatus = graphData?.availability?.status || 'NOT_CONFIGURED';

  const profileByNodeId = new Map();
  for (const profile of Array.isArray(graphData?.assigneeProfiles)
    ? graphData.assigneeProfiles
    : []) {
    if (profile?.assigneeNodeId) {
      profileByNodeId.set(profile.assigneeNodeId, profile);
    }
  }

  const issueEnrichmentByKey = new Map();
  for (const enrichment of Array.isArray(graphData?.issueEnrichments)
    ? graphData.issueEnrichments
    : []) {
    if (enrichment?.issueKey) {
      issueEnrichmentByKey.set(enrichment.issueKey, {
        ...enrichment,
        profile: enrichment.assigneeNodeId
          ? profileByNodeId.get(enrichment.assigneeNodeId) || null
          : null,
      });
    }
  }

  const lookup = { issueEnrichmentByKey };

  if (
    uniqueIssues.length === 0 ||
    !graphData ||
    graphStatus === 'UNAVAILABLE' ||
    graphStatus === 'NOT_CONFIGURED'
  ) {
    return {
      availability: graphData?.availability || {
        status: 'NOT_CONFIGURED',
        reason: 'Teamwork Graph context is not available for insight generation.',
      },
      insights: [],
      summary: {
        crossProjectWorkloadCount: 0,
        teamOwnershipVisibilityCount: 0,
        teamConcentrationCount: 0,
        totalInsights: 0,
      },
    };
  }

  const crossProject = evaluateCrossProjectWorkloadInsights({
    issues: uniqueIssues,
    profileByKey: lookup,
  });
  const ownershipVisibility = evaluateTeamOwnershipVisibilityInsights({
    issues: uniqueIssues,
    graphStatus,
    profileByKey: lookup,
  });
  const teamConcentration = evaluateTeamConcentrationInsights({
    issues: uniqueIssues,
    profileByKey: lookup,
  });

  const dedupedById = new Map();
  for (const insight of [...crossProject, ...ownershipVisibility, ...teamConcentration]) {
    if (!dedupedById.has(insight.id)) {
      dedupedById.set(insight.id, insight);
    }
  }

  const insights = Array.from(dedupedById.values());

  return {
    availability: graphData.availability,
    insights,
    summary: {
      crossProjectWorkloadCount: crossProject.length,
      teamOwnershipVisibilityCount: ownershipVisibility.length,
      teamConcentrationCount: teamConcentration.length,
      totalInsights: insights.length,
    },
  };
}
