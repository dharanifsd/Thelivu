/**
 * THELIVU Release Evidence Builder (Optimized Phase 4A/4B)
 *
 * Assembles a deduplicated, compact, source-attributed evidence package from
 * verified Jira REST data, deterministic Jira risk rules, Teamwork Graph context,
 * and Phase 3D context intelligence insights.
 *
 * Optimization & Integrity Principles:
 * - Deduplicates repeated risk descriptions, repeated per-item source tags, and
 *   overlapping Teamwork Graph assignee/insight fields.
 * - Retains ALL CRITICAL and HIGH-priority Jira risks without omission, plus a
 *   bounded selection of MEDIUM/LOW risks.
 * - Includes Teamwork Graph insights & assignees ONLY when verified (`AVAILABLE` or `PARTIAL`).
 * - Enforces a safe maximum payload budget (~8 KB) while preserving critical risks and limitations.
 * - Strips Jira `accountId`s, emails, access tokens, and internal identities.
 */

import { isIssueUnresolved } from './riskEngine.js';

const MAX_ISSUES_IN_EVIDENCE = 18;
const MAX_LOW_MED_RISKS_IN_EVIDENCE = 6;
const MAX_TOTAL_RISKS_IN_EVIDENCE = 25;
const MAX_INSIGHTS_IN_EVIDENCE = 8;
const MAX_ASSIGNEES_IN_EVIDENCE = 10;
const MAX_EVIDENCE_BYTES = 8000;
const MAX_SUMMARY_LENGTH = 72;

const SENSITIVE_KEYS = new Set([
  'accountid',
  'assigneeaccountid',
  'email',
  'emailaddress',
  'token',
  'accesstoken',
  'authorization',
  'internalidentity',
  'userari',
  'password',
  'secret',
  'apikey',
  'api_key',
  'privatekey',
  'cookie',
  'session',
  'reporter',
]);

/**
 * Sanitizes and truncates untrusted Jira/TWG strings (issue summaries, project names,
 * user display labels) before inclusion in AI prompt context to mitigate control-char,
 * prompt-delimiter injection, and accidental token/email leakage.
 */
export function sanitizeUntrustedText(text, maxLen = MAX_SUMMARY_LENGTH) {
  if (typeof text !== 'string') {
    return '';
  }
  let clean = text
    // Strip ASCII control chars & zero-width obfuscation characters
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\ufeff]/g, ' ')
    // Redact accidentally pasted tokens or emails in Jira summaries
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, '[redacted-token]')
    .replace(/\bATATT[A-Za-z0-9\-_=]{10,}/g, '[redacted-token]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]')
    // Neutralize markdown code fences & role-spoofing prefixes
    .replace(/```+/g, "'''")
    .replace(/\b(system|assistant|developer|instructions)\s*:/gi, '[$1]:')
    .replace(/\s+/g, ' ')
    .trim();

  if (clean.length <= maxLen) {
    return clean;
  }
  return `${clean.slice(0, maxLen - 3)}...`;
}

function truncateText(text, maxLen = MAX_SUMMARY_LENGTH) {
  return sanitizeUntrustedText(text, maxLen);
}

/**
 * Recursively removes any sensitive keys if accidentally passed into evidence objects.
 */
export function stripSensitiveFields(value) {
  if (Array.isArray(value)) {
    return value.map(stripSensitiveFields);
  }
  if (value && typeof value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) {
        continue;
      }
      clean[k] = stripSensitiveFields(v);
    }
    return clean;
  }
  return value;
}

function prioritySortWeight(priority) {
  const p = String(priority || '').toLowerCase();
  if (p === 'highest' || p === 'critical' || p === 'blocker') return 0;
  if (p === 'high') return 1;
  if (p === 'medium') return 2;
  if (p === 'low') return 3;
  return 4;
}

function selectPrioritizedRisks(safeRisks) {
  const criticalAndHigh = [];
  const mediumAndLow = [];

  for (const risk of safeRisks) {
    if (!risk) continue;
    const sev = String(risk.severity || '').toUpperCase();
    if (sev === 'CRITICAL' || sev === 'HIGH') {
      criticalAndHigh.push(risk);
    } else {
      mediumAndLow.push(risk);
    }
  }

  const remainingBudget = Math.max(
    0,
    MAX_TOTAL_RISKS_IN_EVIDENCE - criticalAndHigh.length
  );
  const selectedMedLow = mediumAndLow.slice(
    0,
    Math.min(MAX_LOW_MED_RISKS_IN_EVIDENCE, remainingBudget)
  );

  return {
    selected: [...criticalAndHigh, ...selectedMedLow],
    droppedMedLowCount: mediumAndLow.length - selectedMedLow.length,
  };
}

/**
 * Groups deterministic Jira risks by (type, severity) to eliminate repeated natural-language
 * descriptions and repeated `source: "JIRA_REST"` tags across multiple issues of the same rule.
 */
function deduplicateCompactRisks(selectedRisks) {
  const grouped = new Map();
  for (const risk of selectedRisks) {
    const type = risk.type || 'UNKNOWN_RISK';
    const sev = String(risk.severity || 'MEDIUM').toUpperCase();
    const mapKey = `${type}::${sev}`;
    if (!grouped.has(mapKey)) {
      grouped.set(mapKey, {
        type,
        sev,
        keys: [],
      });
    }
    const bucket = grouped.get(mapKey);
    if (risk.issueKey && !bucket.keys.includes(risk.issueKey)) {
      bucket.keys.push(risk.issueKey);
    }
  }
  return Array.from(grouped.values());
}

/**
 * Deduplicates and compacts Context Intelligence signals so they do not repeat
 * team/assignee/other-project work details already carried in `teamworkGraph.assignees`.
 */
function buildCompactInsights(safeInsights, twgVerified) {
  if (!twgVerified || safeInsights.length === 0) {
    return [];
  }

  const seen = new Set();
  const compact = [];

  for (const insight of safeInsights) {
    if (!insight || !insight.type) continue;
    const keys = Array.isArray(insight.affectedIssueKeys)
      ? Array.from(new Set(insight.affectedIssueKeys.filter(Boolean)))
      : [];
    const users = Array.isArray(insight.relatedUsers)
      ? Array.from(new Set(insight.relatedUsers.filter(Boolean)))
      : [];
    const teams = Array.isArray(insight.relatedTeams)
      ? Array.from(new Set(insight.relatedTeams.map((t) => t?.displayName || t).filter(Boolean)))
      : [];

    const dedupeKey = `${insight.type}::${keys.join(',')}::${users.join(',')}::${teams.join(',')}`;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);

    const entry = {
      type: insight.type,
      sev: insight.severity || insight.classification || 'SIGNAL',
      keys,
    };
    if (users.length > 0) entry.users = users.map((u) => sanitizeUntrustedText(u, 60));
    if (teams.length > 0) entry.teams = teams.map((t) => sanitizeUntrustedText(t, 60));
    if (typeof insight.evidence?.otherProjectActiveCount === 'number') {
      entry.otherProjCount = insight.evidence.otherProjectActiveCount;
    }

    compact.push(entry);
    if (compact.length >= MAX_INSIGHTS_IN_EVIDENCE) {
      break;
    }
  }

  return compact;
}

/**
 * Assembles the sanitized, deduplicated, compact evidence package supplied to Forge LLMs.
 */
export function buildReleaseEvidencePackage({
  project = null,
  release = null,
  issues = [],
  jiraRisks = [],
  graphData = null,
  contextInsights = [],
  jiraPagination = null,
  maxBytes = MAX_EVIDENCE_BYTES,
} = {}) {
  const safeIssues = Array.isArray(issues) ? issues : [];
  const safeRisks = Array.isArray(jiraRisks) ? jiraRisks : [];
  const safeInsights = Array.isArray(contextInsights) ? contextInsights : [];

  // Deduplicate issues by key
  const issueByKey = new Map();
  for (const issue of safeIssues) {
    if (issue && issue.key && !issueByKey.has(issue.key)) {
      issueByKey.set(issue.key, issue);
    }
  }
  const dedupedIssues = Array.from(issueByKey.values());

  // Compute accurate status & priority breakdowns across all loaded issues
  const statusBreakdown = {};
  const priorityBreakdown = {};
  let unresolvedIssueCount = 0;
  let resolvedIssueCount = 0;
  let unassignedUnresolvedCount = 0;

  for (const issue of dedupedIssues) {
    const statusLabel = issue.status || 'Unknown';
    statusBreakdown[statusLabel] = (statusBreakdown[statusLabel] || 0) + 1;

    const priorityLabel = issue.priority || 'Unset';
    priorityBreakdown[priorityLabel] = (priorityBreakdown[priorityLabel] || 0) + 1;

    if (isIssueUnresolved(issue)) {
      unresolvedIssueCount += 1;
      if (!issue.assignee?.displayName) {
        unassignedUnresolvedCount += 1;
      }
    } else {
      resolvedIssueCount += 1;
    }
  }

  const { selected: selectedRisks, droppedMedLowCount } = selectPrioritizedRisks(safeRisks);
  const compactRisks = deduplicateCompactRisks(selectedRisks);

  // Prioritize unresolved & risky issues without duplicating risk text or null fields
  const riskyIssueKeys = new Set(selectedRisks.map((r) => r.issueKey));
  const sortedIssues = [...dedupedIssues].sort((a, b) => {
    const aUnres = isIssueUnresolved(a) ? 0 : 1;
    const bUnres = isIssueUnresolved(b) ? 0 : 1;
    if (aUnres !== bUnres) return aUnres - bUnres;

    const aRisky = riskyIssueKeys.has(a.key) ? 0 : 1;
    const bRisky = riskyIssueKeys.has(b.key) ? 0 : 1;
    if (aRisky !== bRisky) return aRisky - bRisky;

    return prioritySortWeight(a.priority) - prioritySortWeight(b.priority);
  });

  const boundedIssues = sortedIssues.slice(0, MAX_ISSUES_IN_EVIDENCE).map((issue) => {
    const entry = {
      key: issue.key,
      summary: truncateText(issue.summary, MAX_SUMMARY_LENGTH),
      status: issue.status || 'Unknown',
    };
    if (!isIssueUnresolved(issue)) {
      entry.resolved = true;
    }
    if (issue.priority) {
      entry.priority = issue.priority;
    }
    if (issue.dueDate) {
      entry.due = issue.dueDate;
    }
    if (issue.assignee?.displayName) {
      entry.owner = issue.assignee.displayName;
    }
    return entry;
  });

  const twgStatus = graphData?.availability?.status || 'NOT_CONFIGURED';
  const twgReason = graphData?.availability?.reason || null;
  const twgVerified = twgStatus === 'AVAILABLE' || twgStatus === 'PARTIAL';

  const boundedInsights = buildCompactInsights(safeInsights, twgVerified);

  // Deduplicate assignees and omit redundant scopedIssueKeys (already encoded via issues[].owner)
  const assigneeMap = new Map();
  const uniqueTeams = new Set();
  if (twgVerified && Array.isArray(graphData?.assigneeProfiles)) {
    for (const profile of graphData.assigneeProfiles) {
      if (!profile?.displayName || assigneeMap.has(profile.displayName)) {
        continue;
      }
      const teams = Array.isArray(profile.teams)
        ? Array.from(
            new Set(
              profile.teams
                .map((t) => sanitizeUntrustedText(t?.displayName || t, 60))
                .filter(Boolean)
            )
          )
        : [];
      teams.forEach((t) => uniqueTeams.add(t));

      const otherProjKeys = Array.from(
        new Set(
          (Array.isArray(profile.assignedWorkItems) ? profile.assignedWorkItems : [])
            .filter((w) => w && w.isOtherProject && w.isActive && w.key)
            .map((w) => w.key)
        )
      ).slice(0, 5);

      const compactProfile = {
        name: sanitizeUntrustedText(profile.displayName, 60),
        teams,
        activeCount: profile.workload?.activeAssigned ?? null,
        otherProjActive: profile.workload?.otherProjectActive ?? null,
      };
      if (otherProjKeys.length > 0) {
        compactProfile.otherProjKeys = otherProjKeys;
      }
      if (
        profile.teamQueryStatus !== 'AVAILABLE' ||
        profile.workItemsQueryStatus !== 'AVAILABLE' ||
        profile.workload?.paginationLimited
      ) {
        compactProfile.incomplete = true;
      }
      assigneeMap.set(profile.displayName, stripSensitiveFields(compactProfile));
      if (assigneeMap.size >= MAX_ASSIGNEES_IN_EVIDENCE) {
        break;
      }
    }
  }
  const twgProfiles = Array.from(assigneeMap.values());

  const limitations = [];
  if (dedupedIssues.length === 0) {
    limitations.push('Zero Jira issues loaded for selected scope.');
  }
  if (jiraPagination && jiraPagination.isLast === false) {
    limitations.push(
      `Jira backlog is paginated (${dedupedIssues.length} issues loaded).`
    );
  }
  if (dedupedIssues.length > boundedIssues.length) {
    limitations.push(
      `Issue list capped at ${boundedIssues.length}/${dedupedIssues.length}.`
    );
  }
  if (droppedMedLowCount > 0) {
    limitations.push(
      `Omitted ${droppedMedLowCount} Medium/Low risk(s) to preserve compact evidence.`
    );
  }
  if (twgStatus === 'UNAVAILABLE') {
    limitations.push(
      `Teamwork Graph UNAVAILABLE (${twgReason || 'access/API error'}); teams & workloads unknown.`
    );
  } else if (twgStatus === 'PARTIAL') {
    limitations.push(
      `Teamwork Graph PARTIAL (${twgReason || 'incomplete sub-queries'}); missing values != zero.`
    );
  } else if (twgStatus === 'NOT_CONFIGURED') {
    limitations.push(
      `Teamwork Graph inactive (${twgReason || 'no assigned issues'}).`
    );
  }

  const activeSources = twgVerified ? ['JIRA_REST', 'TEAMWORK_GRAPH'] : ['JIRA_REST'];

  const twgSection = {
    status: twgStatus,
  };
  if (twgReason) twgSection.reason = twgReason;
  if (uniqueTeams.size > 0) twgSection.teams = Array.from(uniqueTeams);
  if (twgVerified && graphData?.workloadSummary) {
    twgSection.summary = {
      assignees: graphData.workloadSummary.totalAssignees,
      activeItems: graphData.workloadSummary.totalActiveWorkItems,
      otherProjItems: graphData.workloadSummary.totalOtherProjectWorkItems,
      ...(graphData.workloadSummary.anyPaginationLimited ? { capped: true } : {}),
    };
  }
  twgSection.assignees = twgProfiles;

  let evidencePackage = stripSensitiveFields({
    project: project
      ? {
          key: project.key,
          name: sanitizeUntrustedText(project.name || project.key, 80),
        }
      : null,
    release: release
      ? {
          id: String(release.id),
          name: sanitizeUntrustedText(release.name, 80),
          ...(release.releaseDate ? { target: release.releaseDate } : {}),
          ...(release.released ? { released: true } : {}),
        }
      : { id: 'all', name: 'All Releases' },
    counts: {
      totalIssuesLoaded: dedupedIssues.length,
      unresolvedIssueCount,
      resolvedIssueCount,
      unassignedUnresolvedCount,
      jiraRiskCount: safeRisks.length,
      contextInsightCount: boundedInsights.length,
    },
    breakdowns: {
      byStatus: statusBreakdown,
      byPriority: priorityBreakdown,
    },
    issues: boundedIssues,
    jiraRisks: compactRisks,
    contextInsights: boundedInsights,
    teamworkGraph: twgSection,
    evidenceMetadata: {
      sources: activeSources,
      jiraPaginationComplete: jiraPagination ? Boolean(jiraPagination.isLast) : true,
      teamworkGraphStatus: twgStatus,
      truncated: {
        issuesTruncated: dedupedIssues.length > boundedIssues.length,
        risksTruncated: droppedMedLowCount > 0,
        insightsTruncated: twgVerified && safeInsights.length > boundedInsights.length,
      },
      limitations,
    },
  });

  // Progressive payload size enforcement: keep ALL CRITICAL/HIGH risks and limitations intact
  const effectiveMaxBytes = Math.max(2500, Number(maxBytes) || MAX_EVIDENCE_BYTES);
  if (Buffer.byteLength(JSON.stringify(evidencePackage), 'utf8') > effectiveMaxBytes) {
    const highCritRisks = evidencePackage.jiraRisks.filter(
      (r) => r.sev === 'CRITICAL' || r.sev === 'HIGH'
    );
    const keepIssuesCount = Math.min(8, evidencePackage.issues.length);

    evidencePackage = {
      ...evidencePackage,
      issues: evidencePackage.issues.slice(0, keepIssuesCount).map((i) => ({
        key: i.key,
        summary: truncateText(i.summary, 42),
        status: i.status,
        ...(i.priority ? { priority: i.priority } : {}),
        ...(i.owner ? { owner: i.owner } : {}),
      })),
      jiraRisks: highCritRisks,
      evidenceMetadata: {
        ...evidencePackage.evidenceMetadata,
        truncated: {
          ...evidencePackage.evidenceMetadata.truncated,
          payloadSizeTrimmed: true,
        },
      },
    };
  }

  return evidencePackage;
}

/**
 * Returns the set of all Jira issue keys present in the validated evidence package
 * (used to verify/filter AI citations and reject hallucinated keys).
 */
export function extractValidIssueKeys(evidencePackage) {
  const keys = new Set();

  for (const issue of evidencePackage?.issues || []) {
    if (issue?.key) keys.add(issue.key);
  }
  for (const risk of evidencePackage?.jiraRisks || []) {
    if (risk?.issueKey) keys.add(risk.issueKey);
    for (const k of risk?.keys || []) {
      if (k) keys.add(k);
    }
  }
  for (const insight of evidencePackage?.contextInsights || []) {
    for (const key of insight?.keys || []) {
      if (key) keys.add(key);
    }
    for (const key of insight?.affectedIssueKeys || []) {
      if (key) keys.add(key);
    }
    for (const key of insight?.otherProjectIssueKeys || []) {
      if (key) keys.add(key);
    }
    for (const key of insight?.evidence?.otherProjectIssueKeys || []) {
      if (key) keys.add(key);
    }
  }
  for (const assignee of evidencePackage?.teamworkGraph?.assignees || []) {
    for (const key of assignee?.otherProjKeys || []) {
      if (key) keys.add(key);
    }
    for (const key of assignee?.scopedIssueKeys || []) {
      if (key) keys.add(key);
    }
    for (const key of assignee?.sampleOtherProjectIssueKeys || []) {
      if (key) keys.add(key);
    }
  }

  return keys;
}

/**
 * Determines whether the evidence package contains sufficient Jira data for AI explanation.
 */
export function isEvidenceSufficient(evidencePackage) {
  if (!evidencePackage || !evidencePackage.project?.key) {
    return {
      sufficient: false,
      reason: 'A valid Jira project context is required before generating AI release analysis.',
    };
  }
  if (!evidencePackage.counts || evidencePackage.counts.totalIssuesLoaded === 0) {
    return {
      sufficient: false,
      reason:
        'No Jira issues were found in the selected project/release scope. Add or select issues before running AI Release Analysis.',
    };
  }
  return { sufficient: true, reason: null };
}

/**
 * Selects only the most relevant evidence slice for a specific conversational question
 * and recent history without sacrificing counts, breakdowns, risks, or availability metadata.
 */
export function selectQuestionRelevantEvidence(
  evidencePackage,
  question = '',
  history = []
) {
  if (!evidencePackage || typeof evidencePackage !== 'object') {
    return evidencePackage;
  }

  const validKeys = extractValidIssueKeys(evidencePackage);
  const citedKeys = new Set();
  const keyPattern = /\b([A-Z][A-Z0-9]+-\d+)\b/g;

  const scanText = (text) => {
    if (typeof text !== 'string') return;
    let m;
    while ((m = keyPattern.exec(text)) !== null) {
      if (validKeys.has(m[1])) {
        citedKeys.add(m[1]);
      }
    }
  };

  scanText(question);
  // Also resolve pronouns like "it" / "that issue" from the most recent turns if a key was just discussed
  if (citedKeys.size === 0 && Array.isArray(history)) {
    for (const turn of history.slice(-2)) {
      scanText(turn?.content);
    }
  }

  const allIssues = Array.isArray(evidencePackage.issues) ? evidencePackage.issues : [];
  const allRisks = Array.isArray(evidencePackage.jiraRisks) ? evidencePackage.jiraRisks : [];
  const allInsights = Array.isArray(evidencePackage.contextInsights)
    ? evidencePackage.contextInsights
    : [];
  const allAssignees = Array.isArray(evidencePackage.teamworkGraph?.assignees)
    ? evidencePackage.teamworkGraph.assignees
    : [];

  // 1) Question focuses on specific issue key(s): return targeted issue/risk/assignee slices
  if (citedKeys.size > 0) {
    const matchedIssues = allIssues.filter((i) => i && citedKeys.has(i.key));
    const matchedOwners = new Set(matchedIssues.map((i) => i.owner).filter(Boolean));

    const matchedRisks = allRisks
      .map((risk) => {
        if (risk?.issueKey && citedKeys.has(risk.issueKey)) {
          return risk;
        }
        const overlapping = (risk?.keys || []).filter((k) => citedKeys.has(k));
        return overlapping.length > 0 ? { ...risk, keys: overlapping } : null;
      })
      .filter(Boolean);

    const matchedInsights = allInsights.filter((ins) => {
      const insKeys = ins?.keys || ins?.affectedIssueKeys || [];
      return insKeys.some((k) => citedKeys.has(k));
    });

    const matchedAssignees = allAssignees.filter(
      (a) =>
        matchedOwners.has(a?.name) ||
        (Array.isArray(a?.otherProjKeys) && a.otherProjKeys.some((k) => citedKeys.has(k)))
    );

    return {
      ...evidencePackage,
      issues: matchedIssues.length > 0 ? matchedIssues : allIssues.slice(0, 6),
      jiraRisks: matchedRisks,
      contextInsights: matchedInsights,
      teamworkGraph: {
        ...evidencePackage.teamworkGraph,
        assignees: matchedAssignees,
      },
      evidenceMetadata: {
        ...evidencePackage.evidenceMetadata,
        questionScoped: true,
        focusedIssueKeys: Array.from(citedKeys),
      },
    };
  }

  // 2) Generic readiness / follow-up turn: cap issue list and trim summaries to reduce input tokens
  const isFollowUp = Array.isArray(history) && history.length > 0;
  const maxIssues = isFollowUp ? 6 : 10;

  return {
    ...evidencePackage,
    issues: allIssues.slice(0, maxIssues).map((i) => ({
      ...i,
      summary: truncateText(i.summary, 52),
    })),
  };
}
