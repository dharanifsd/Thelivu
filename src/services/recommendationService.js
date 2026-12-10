/**
 * THELIVU Prioritized Recommendation & Evidence Traceability Service (Phase 4C)
 *
 * Grounds AI findings and recommendations in verified Jira REST (`JIRA_REST`) and
 * Teamwork Graph (`TEAMWORK_GRAPH`) evidence, prioritizes recommendations using
 * deterministic risk severity and evidence depth, and clearly marks all actions
 * as advisory recommendations (never confirmed Jira mutations).
 */

const SEVERITY_RANK = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
};

const DELIVERY_BENEFIT_BY_RULE = {
  BLOCKED_WORK: 'Removes active dependency bottlenecks so downstream release scope can proceed.',
  UNASSIGNED_CRITICAL_WORK: 'Establishes clear owner accountability for critical release deliverables.',
  OVERDUE_ISSUE: 'Restores schedule visibility and aligns committed delivery timelines.',
  INCOMPLETE_RELEASE_SCOPE: 'Clarifies version readiness and avoids surprise last-minute scope cuts.',
  MISSING_DELIVERY_DATE: 'Creates measurable delivery target dates for critical work tracking.',
  CROSS_PROJECT_WORKLOAD: 'Balances competing cross-project contention on shared release owners.',
  TEAM_CONCENTRATION: 'Reduces single-team delivery bottleneck exposure across critical issues.',
  TEAM_OWNERSHIP_VISIBILITY: 'Confirms team escalation paths for critical release work.',
};

function severityWeight(sev) {
  const normalized = String(sev || 'MEDIUM').trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(SEVERITY_RANK, normalized)
    ? SEVERITY_RANK[normalized]
    : 2;
}

/**
 * Extracts deterministic supporting evidence items from `evidencePackage` matching `issueKeys`.
 */
export function deriveSupportingEvidence(issueKeys = [], evidencePackage = {}) {
  const keySet = new Set(Array.isArray(issueKeys) ? issueKeys.filter(Boolean) : []);
  const matchedRisks = [];
  const matchedInsights = [];
  const issueSnapshots = [];

  if (keySet.size === 0) {
    return {
      risks: [],
      insights: [],
      issueSnapshots: [],
      highestRiskSeverity: null,
      sources: evidencePackage?.evidenceMetadata?.sources || ['JIRA_REST'],
      availabilityStatus: evidencePackage?.evidenceMetadata?.teamworkGraphStatus || 'NOT_CONFIGURED',
    };
  }

  for (const risk of evidencePackage?.jiraRisks || []) {
    const riskKeys = risk?.issueKey
      ? [risk.issueKey]
      : Array.isArray(risk?.keys)
      ? risk.keys
      : [];
    const overlapping = riskKeys.filter((k) => keySet.has(k));
    if (overlapping.length > 0) {
      matchedRisks.push({
        type: risk.type,
        severity: String(risk.severity || risk.sev || 'MEDIUM').toUpperCase(),
        issueKeys: overlapping,
        source: 'JIRA_REST',
      });
    }
  }

  for (const insight of evidencePackage?.contextInsights || []) {
    const insightKeys = Array.isArray(insight?.keys)
      ? insight.keys
      : Array.isArray(insight?.affectedIssueKeys)
      ? insight.affectedIssueKeys
      : [];
    const overlapping = insightKeys.filter((k) => keySet.has(k));
    if (overlapping.length > 0) {
      matchedInsights.push({
        type: insight.type,
        severity: String(insight.severity || insight.sev || 'SIGNAL').toUpperCase(),
        issueKeys: overlapping,
        teams: Array.isArray(insight.teams) ? insight.teams : [],
        source: 'TEAMWORK_GRAPH',
      });
    }
  }

  for (const issue of evidencePackage?.issues || []) {
    if (!issue?.key) continue;
    if (keySet.has(issue.key)) {
      issueSnapshots.push({
        key: issue.key,
        status: issue.status || 'Unknown',
        priority: issue.priority || null,
        dueDate: issue.due || issue.dueDate || null,
        owner: issue.owner || issue.assignee?.displayName || null,
        source: 'JIRA_REST',
      });
    }
  }

  let highestSeverity = null;
  for (const r of matchedRisks) {
    if (!highestSeverity || severityWeight(r.severity) < severityWeight(highestSeverity)) {
      highestSeverity = r.severity;
    }
  }

  const sources = new Set();
  if (matchedRisks.length > 0 || issueSnapshots.length > 0) {
    sources.add('JIRA_REST');
  }
  if (matchedInsights.length > 0) {
    sources.add('TEAMWORK_GRAPH');
  }

  return {
    risks: matchedRisks,
    insights: matchedInsights,
    issueSnapshots: issueSnapshots.slice(0, 6),
    highestRiskSeverity: highestSeverity,
    sources: Array.from(sources),
    availabilityStatus: evidencePackage?.evidenceMetadata?.teamworkGraphStatus || 'NOT_CONFIGURED',
  };
}

/**
 * Resolves a concrete expected delivery benefit grounded in matched deterministic risk rules
 * or context signals when available.
 */
function resolveExpectedBenefit(supportingEvidence, providedBenefit) {
  if (typeof providedBenefit === 'string' && providedBenefit.trim()) {
    return providedBenefit.trim();
  }
  const firstRiskType = supportingEvidence?.risks?.[0]?.type;
  if (firstRiskType && DELIVERY_BENEFIT_BY_RULE[firstRiskType]) {
    return DELIVERY_BENEFIT_BY_RULE[firstRiskType];
  }
  const firstInsightType = supportingEvidence?.insights?.[0]?.type;
  if (firstInsightType && DELIVERY_BENEFIT_BY_RULE[firstInsightType]) {
    return DELIVERY_BENEFIT_BY_RULE[firstInsightType];
  }
  return 'Improves delivery predictability and release confidence based on current Jira scope.';
}

/**
 * Builds, validates, and deterministically prioritizes recommended engineering actions.
 * - Never claims Jira mutations were executed (`advisoryStatus: 'RECOMMENDED_NOT_EXECUTED'`).
 * - Escalates priority if matched deterministic risks carry a higher severity than requested.
 */
export function buildPrioritizedRecommendations({
  rawActions = [],
  evidencePackage = {},
  maxCount = 3,
  fallbackToDeterministic = false,
} = {}) {
  const normalized = [];

  for (let idx = 0; idx < (Array.isArray(rawActions) ? rawActions.length : 0); idx += 1) {
    const item = rawActions[idx];
    if (!item || typeof item.action !== 'string' || !item.action.trim()) {
      continue;
    }

    const citedKeys = Array.isArray(item.relatedIssueKeys)
      ? item.relatedIssueKeys
      : Array.isArray(item.affectedIssueKeys)
      ? item.affectedIssueKeys
      : Array.isArray(item.issueKeys)
      ? item.issueKeys
      : [];

    const supportingEvidence = deriveSupportingEvidence(citedKeys, evidencePackage);
    const modelPriority = String(item.priority || 'MEDIUM').trim().toUpperCase();
    const validModelPriority = Object.prototype.hasOwnProperty.call(SEVERITY_RANK, modelPriority)
      ? modelPriority
      : 'MEDIUM';

    // Deterministic severity takes precedence if underlying Jira risk is more severe
    const effectivePriority =
      supportingEvidence.highestRiskSeverity &&
      severityWeight(supportingEvidence.highestRiskSeverity) < severityWeight(validModelPriority)
        ? supportingEvidence.highestRiskSeverity
        : validModelPriority;

    normalized.push({
      id: `rec:${idx}:${citedKeys.join(',') || 'scope'}`,
      action: item.action.trim(),
      priority: effectivePriority,
      reason: typeof item.reason === 'string' ? item.reason.trim() : '',
      relatedIssueKeys: citedKeys,
      affectedIssueKeys: citedKeys,
      supportingEvidence,
      expectedDeliveryBenefit: resolveExpectedBenefit(
        supportingEvidence,
        item.expectedDeliveryBenefit || item.expectedBenefit
      ),
      advisoryStatus: 'RECOMMENDED_NOT_EXECUTED',
      origin: supportingEvidence.risks.length > 0 ? 'JIRA_RISK_BACKED' : 'AI_SYNTHESIS',
    });
  }

  // Deterministic fallback recommendations from top Jira risks only when explicitly requested
  if (fallbackToDeterministic && normalized.length === 0 && Array.isArray(evidencePackage?.jiraRisks)) {
    const sortedRisks = [...evidencePackage.jiraRisks].sort(
      (a, b) => severityWeight(a.severity || a.sev) - severityWeight(b.severity || b.sev)
    );
    for (let idx = 0; idx < Math.min(maxCount, sortedRisks.length); idx += 1) {
      const risk = sortedRisks[idx];
      const keys = risk.issueKey ? [risk.issueKey] : Array.isArray(risk.keys) ? risk.keys : [];
      const supportingEvidence = deriveSupportingEvidence(keys, evidencePackage);
      const sev = String(risk.severity || risk.sev || 'MEDIUM').toUpperCase();
      normalized.push({
        id: `rec:det:${risk.type}:${keys.join(',')}`,
        action:
          risk.recommendedAction ||
          `Address ${risk.type.toLowerCase().replace(/_/g, ' ')} on ${keys.join(', ') || 'release scope'}.`,
        priority: sev,
        reason: risk.description || `Deterministic rule ${risk.type} triggered (${sev}).`,
        relatedIssueKeys: keys,
        affectedIssueKeys: keys,
        supportingEvidence,
        expectedDeliveryBenefit: resolveExpectedBenefit(supportingEvidence, null),
        advisoryStatus: 'RECOMMENDED_NOT_EXECUTED',
        origin: 'DETERMINISTIC_RISK',
      });
    }
  }

  // Deterministic sort: priority severity rank ascending, then evidence count descending
  normalized.sort((a, b) => {
    const prioDiff = severityWeight(a.priority) - severityWeight(b.priority);
    if (prioDiff !== 0) {
      return prioDiff;
    }
    const evA =
      (a.supportingEvidence?.risks?.length || 0) + (a.supportingEvidence?.insights?.length || 0);
    const evB =
      (b.supportingEvidence?.risks?.length || 0) + (b.supportingEvidence?.insights?.length || 0);
    return evB - evA;
  });

  return normalized.slice(0, maxCount);
}
