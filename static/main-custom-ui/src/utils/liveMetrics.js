/**
 * Live Jira Metric & Release Readiness Calculation Helpers
 *
 * Computes dashboard metrics and release statuses solely from live Jira projects,
 * versions, issues, and deterministic backend risk records.
 */

function isUnresolved(issue) {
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

/**
 * Derives release readiness cards directly from Jira project versions and associated issues/risks.
 * Never invents release dates or statuses.
 */
export function buildLiveReleaseCards({
  releases = [],
  issues = [],
  baseRisks = [],
  releaseRisksByVersionId = {},
}) {
  const today = new Date().toISOString().slice(0, 10);

  return releases.map((release) => {
    const releaseId = String(release.id);
    const matchingIssues = issues.filter((issue) =>
      Array.isArray(issue.fixVersions)
        ? issue.fixVersions.some((fv) => String(fv.id) === releaseId)
        : false
    );

    const matchingIssueKeys = new Set(matchingIssues.map((issue) => issue.key));
    const unresolvedIssues = matchingIssues.filter(isUnresolved);

    const issueRisksForRelease = baseRisks.filter((risk) =>
      matchingIssueKeys.has(risk.issueKey)
    );
    const scopeRisks = Array.isArray(releaseRisksByVersionId[releaseId])
      ? releaseRisksByVersionId[releaseId]
      : [];

    const combinedRisks = [...issueRisksForRelease, ...scopeRisks];
    const hasCriticalBlocker = combinedRisks.some(
      (risk) => risk.severity === 'CRITICAL' || risk.type === 'BLOCKED_WORK'
    );
    const isPastDueUnreleased =
      !release.released &&
      !release.archived &&
      Boolean(release.releaseDate && release.releaseDate < today && unresolvedIssues.length > 0);

    let status = 'Ready';
    if (release.archived) {
      status = 'Archived';
    } else if (release.released) {
      status = 'Released';
    } else if (hasCriticalBlocker) {
      status = 'Blocked';
    } else if (combinedRisks.length > 0 || isPastDueUnreleased || unresolvedIssues.length > 0) {
      status = 'At Risk';
    }

    return {
      ...release,
      status,
      totalIssueCount: matchingIssues.length,
      unresolvedIssueCount: unresolvedIssues.length,
      openRiskCount: combinedRisks.length,
      associatedIssues: matchingIssues,
      associatedRisks: combinedRisks,
    };
  });
}

/**
 * Calculates the 4 Overview metric cards from live Jira data.
 * If an underlying API request failed, displays `—` rather than misleading zeroes.
 */
export function computeLiveMetrics({
  projectsCount,
  projectsFailed,
  issuesFailed,
  releasesFailed,
  selectedProjectKey,
  releaseCards,
  activeRisks,
}) {
  const openRisksCount = issuesFailed ? '—' : activeRisks.length;
  const criticalBlockersCount = issuesFailed
    ? '—'
    : activeRisks.filter(
        (risk) => risk.severity === 'CRITICAL' || risk.type === 'BLOCKED_WORK'
      ).length;

  const releasesAtRiskCount =
    releasesFailed || issuesFailed
      ? '—'
      : releaseCards.filter(
          (rel) => rel.status === 'At Risk' || rel.status === 'Blocked'
        ).length;

  return [
    {
      id: 'projects-analysed',
      label: 'Projects Analysed',
      value: projectsFailed ? '—' : projectsCount,
      caption: projectsFailed
        ? 'Unavailable (API error)'
        : selectedProjectKey
        ? `Active project: ${selectedProjectKey}`
        : 'Accessible Jira projects',
    },
    {
      id: 'open-risks',
      label: 'Open Risks',
      value: openRisksCount,
      caption: issuesFailed ? 'Issue retrieval failed' : 'Deterministic risk engine',
    },
    {
      id: 'critical-blockers',
      label: 'Critical Blockers',
      value: criticalBlockersCount,
      caption: issuesFailed ? 'Issue retrieval failed' : 'Critical & blocked work',
    },
    {
      id: 'releases-at-risk',
      label: 'Releases At Risk',
      value: releasesAtRiskCount,
      caption:
        releasesFailed || issuesFailed
          ? 'Release or issue data unavailable'
          : 'Unreleased versions with risks',
    },
  ];
}
