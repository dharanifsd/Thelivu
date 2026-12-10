import { resolveJiraBrowseUrl } from './jiraUrls.js';

const RULE_CATEGORY_LABELS = {
  OVERDUE_ISSUE: 'Schedule',
  UNASSIGNED_CRITICAL_WORK: 'Ownership',
  BLOCKED_WORK: 'Dependency',
  INCOMPLETE_RELEASE_SCOPE: 'Release Scope',
  MISSING_DELIVERY_DATE: 'Planning',
};

const TWG_BADGE_MAP = {
  AVAILABLE: { label: 'LIVE TEAMWORK GRAPH', tone: 'LIVE TEAMWORK GRAPH' },
  PARTIAL: { label: 'PARTIAL GRAPH DATA', tone: 'PARTIAL GRAPH DATA' },
  UNAVAILABLE: { label: 'TEAMWORK GRAPH UNAVAILABLE', tone: 'TEAMWORK GRAPH UNAVAILABLE' },
  NOT_CONFIGURED: { label: 'TEAMWORK GRAPH NOT CONFIGURED', tone: 'TEAMWORK GRAPH NOT CONFIGURED' },
};

/**
 * Resolves the active issue object for the drawer from loaded Jira issues by key.
 */
export function resolveSelectedDrawerIssue(issues, selectedIssueKey) {
  if (!selectedIssueKey || !Array.isArray(issues)) {
    return null;
  }
  return issues.find((issue) => issue && issue.key === selectedIssueKey) || null;
}

/**
 * Extracts plain text from either a plain string description or a minimal Atlassian Document Format (ADF) node.
 */
export function extractIssueDescription(rawDescription) {
  if (typeof rawDescription === 'string') {
    const trimmed = rawDescription.trim();
    return trimmed || null;
  }
  if (!rawDescription || typeof rawDescription !== 'object') {
    return null;
  }

  const chunks = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') {
      return;
    }
    if (typeof node.text === 'string' && node.text.trim()) {
      chunks.push(node.text);
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
      }
      if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'listItem') {
        chunks.push('\n');
      }
    }
  };
  walk(rawDescription);

  const normalized = chunks
    .join(' ')
    .replace(/\s+\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return normalized || null;
}

/**
 * Handles keyboard events for closing the issue drawer on Escape.
 */
export function handleDrawerEscapeKey(event, onClose) {
  if (event && event.key === 'Escape' && typeof onClose === 'function') {
    if (typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    onClose();
  }
}

/**
 * Assembles the normalized view model for the In-App Issue Details Drawer directly
 * from existing Jira REST issues, deterministic risk findings, and Teamwork Graph data.
 * Never fabricates missing data and clearly separates unavailable data from zero counts.
 */
export function buildIssueDrawerData({
  issue,
  risks = [],
  contextGraph = null,
  contextGraphLoading = false,
  contextGraphError = null,
  siteUrl = '',
} = {}) {
  if (!issue || !issue.key) {
    return null;
  }

  const jiraBrowseUrl = resolveJiraBrowseUrl(issue.issueUrl, issue.key, siteUrl);
  const description = extractIssueDescription(issue.description);
  const fixVersions = Array.isArray(issue.fixVersions) ? issue.fixVersions : [];
  const issueLinks = Array.isArray(issue.issueLinks) ? issue.issueLinks : [];

  const issueRisks = (Array.isArray(risks) ? risks : [])
    .filter((risk) => risk && risk.issueKey === issue.key)
    .map((risk) => ({
      ...risk,
      categoryLabel: RULE_CATEGORY_LABELS[risk.type] || 'Delivery Rule',
      source: risk.source || 'JIRA_REST',
    }));

  const graphStatus = contextGraphError
    ? 'UNAVAILABLE'
    : contextGraph?.availability?.status || 'NOT_CONFIGURED';
  const graphBadge = TWG_BADGE_MAP[graphStatus] || TWG_BADGE_MAP.NOT_CONFIGURED;
  const graphReason = contextGraphError?.message || contextGraph?.availability?.reason || null;

  const enrichments = Array.isArray(contextGraph?.issueEnrichments)
    ? contextGraph.issueEnrichments
    : [];
  const profiles = Array.isArray(contextGraph?.assigneeProfiles)
    ? contextGraph.assigneeProfiles
    : [];
  const allInsights = Array.isArray(contextGraph?.contextInsights)
    ? contextGraph.contextInsights
    : [];

  const enrichment = enrichments.find((entry) => entry && entry.issueKey === issue.key) || null;
  const profile = enrichment?.assigneeNodeId
    ? profiles.find((p) => p && p.assigneeNodeId === enrichment.assigneeNodeId) || null
    : null;

  const issueInsights = allInsights.filter(
    (insight) =>
      insight &&
      Array.isArray(insight.affectedIssueKeys) &&
      insight.affectedIssueKeys.includes(issue.key)
  );

  const isAssigned = Boolean(issue.assignee?.displayName);
  let orgContext;

  if (!isAssigned) {
    orgContext = {
      state: 'UNASSIGNED',
      graphStatus,
      graphBadge,
      graphReason,
      loading: Boolean(contextGraphLoading),
      error: contextGraphError || null,
      assigneeDisplayName: null,
      teamStatus: 'NOT_APPLICABLE',
      teams: [],
      teamError: null,
      workloadStatus: 'NOT_APPLICABLE',
      workload: null,
      workloadError: null,
      otherProjectWorkItems: [],
      insights: issueInsights,
    };
  } else if (contextGraphLoading && !contextGraph) {
    orgContext = {
      state: 'LOADING',
      graphStatus,
      graphBadge,
      graphReason,
      loading: true,
      error: null,
      assigneeDisplayName: issue.assignee.displayName,
      teamStatus: 'LOADING',
      teams: [],
      teamError: null,
      workloadStatus: 'LOADING',
      workload: null,
      workloadError: null,
      otherProjectWorkItems: [],
      insights: [],
    };
  } else if (contextGraphError && !contextGraph) {
    orgContext = {
      state: 'ERROR',
      graphStatus: 'UNAVAILABLE',
      graphBadge: TWG_BADGE_MAP.UNAVAILABLE,
      graphReason: contextGraphError.message || 'Unable to retrieve Teamwork Graph context.',
      loading: false,
      error: contextGraphError,
      assigneeDisplayName: issue.assignee.displayName,
      teamStatus: 'UNAVAILABLE',
      teams: [],
      teamError: contextGraphError.message || 'Teamwork Graph request failed.',
      workloadStatus: 'UNAVAILABLE',
      workload: null,
      workloadError: contextGraphError.message || 'Teamwork Graph request failed.',
      otherProjectWorkItems: [],
      insights: [],
    };
  } else {
    const teamQueryStatus = profile?.teamQueryStatus || (graphStatus === 'NOT_CONFIGURED' ? 'NOT_CONFIGURED' : 'UNAVAILABLE');
    const workItemsQueryStatus = profile?.workItemsQueryStatus || (graphStatus === 'NOT_CONFIGURED' ? 'NOT_CONFIGURED' : 'UNAVAILABLE');
    const teams = Array.isArray(profile?.teams)
      ? profile.teams
      : Array.isArray(enrichment?.teams)
      ? enrichment.teams
      : [];
    const workload = profile?.workload || enrichment?.workload || null;
    const assignedItems = Array.isArray(profile?.assignedWorkItems)
      ? profile.assignedWorkItems
      : [];
    const otherProjectWorkItems = assignedItems.filter(
      (item) => item && item.isOtherProject && item.isActive
    );

    orgContext = {
      state: profile ? 'RESOLVED' : graphStatus,
      graphStatus,
      graphBadge,
      graphReason,
      loading: Boolean(contextGraphLoading),
      error: contextGraphError || null,
      assigneeDisplayName: issue.assignee.displayName,
      teamStatus: teamQueryStatus,
      teams,
      teamError: profile?.teamQueryError || null,
      workloadStatus: workItemsQueryStatus,
      workload,
      workloadError: profile?.workItemsQueryError || null,
      otherProjectWorkItems,
      insights: issueInsights,
    };
  }

  return {
    issue: {
      id: issue.id,
      key: issue.key,
      summary: issue.summary || '',
      issueType: issue.issueType || 'Issue',
      status: issue.status || 'Unknown',
      statusCategory: issue.statusCategory || null,
      priority: issue.priority || null,
      assigneeDisplayName: issue.assignee?.displayName || null,
      reporterDisplayName: issue.reporter?.displayName || null,
      dueDate: issue.dueDate || null,
      resolution: issue.resolution || null,
      fixVersions,
      description,
      issueLinks,
      jiraBrowseUrl,
    },
    risks: issueRisks,
    orgContext,
  };
}
