/**
 * THELIVU Teamwork Graph Context Service (Phase 3C)
 *
 * Connects Jira release/issue context to organizational Teamwork Graph context using ONLY
 * fields verified against the live site SDL on `dharanikaurcm.atlassian.net`:
 * - `atlassianUserInTeams(userId, first, after)` -> `AtlassianTeam`
 * - `atlassianUserAssignedJiraWorkItems(userId, first, after)` -> `JiraWorkItem`
 *
 * Guarantees:
 * - Strict backend-only ARI construction (`ari:cloud:identity::user/<accountId>` and
 *   `ari:cloud:jira:<cloudId>:issue/<issueId>`).
 * - Frontend-safe pseudonymized user node IDs (`user:<sha256_12>`); never exposes `accountId`.
 * - Honest source attribution (`JIRA_REST` vs `TEAMWORK_GRAPH`) and availability classification
 *   (`AVAILABLE`, `PARTIAL`, `UNAVAILABLE`, `NOT_CONFIGURED`).
 * - Zero fabricated team memberships or arbitrary overload scores.
 */

import { createHash } from 'node:crypto';
import {
  TWG_ERROR_CODES,
  executePaginatedCuratedQuery,
} from './teamworkGraphClient.js';

const DEFAULT_MAX_ASSIGNEES = 15;
const DEFAULT_MAX_WORK_ITEMS_PAGES = 4; // Up to 100 items per user (4 * 25)
const DEFAULT_MAX_TEAMS_PAGES = 2; // Up to 50 teams per user (2 * 25)

/**
 * Verified GraphQL query for `atlassianUserInTeams` against the live site SDL.
 */
export const GET_USER_TEAMS_QUERY = `
  query thelivu_getUserTeams($userId: ID!, $first: Int, $after: String) {
    atlassianUserInTeams(userId: $userId, first: $first, after: $after) {
      edges {
        node {
          ... on AtlassianTeam {
            id
            displayName
            description
            profileUrl
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

/**
 * Verified GraphQL query for `atlassianUserAssignedJiraWorkItems` against the live site SDL.
 */
export const GET_USER_ASSIGNED_WORK_ITEMS_QUERY = `
  query thelivu_getUserAssignedWorkItems($userId: ID!, $first: Int, $after: String) {
    atlassianUserAssignedJiraWorkItems(userId: $userId, first: $first, after: $after) {
      edges {
        node {
          ... on JiraWorkItem {
            id
            issueId
            key
            summary
            dueAt
            resolvedAt
            webUrl
            issueType {
              name
            }
            status {
              name
              statusCategory {
                key
                name
              }
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

/**
 * Constructs an Atlassian Identity User ARI strictly for backend TWG queries.
 */
export function buildAtlassianUserAri(accountId) {
  if (typeof accountId !== 'string' || !accountId.trim()) {
    return null;
  }
  return `ari:cloud:identity::user/${accountId.trim()}`;
}

/**
 * Constructs a Jira Work Item ARI from Forge `cloudId` and Jira numeric `issueId`.
 */
export function buildJiraWorkItemAri(cloudId, issueId) {
  if (
    typeof cloudId !== 'string' ||
    !cloudId.trim() ||
    (typeof issueId !== 'string' && typeof issueId !== 'number') ||
    !String(issueId).trim()
  ) {
    return null;
  }
  return `ari:cloud:jira:${cloudId.trim()}:issue/${String(issueId).trim()}`;
}

/**
 * Creates a deterministic, frontend-safe user node ID so raw Jira `accountId`s
 * are never leaked into browser payloads.
 */
export function pseudonymizeUserNodeId(accountId) {
  const digest = createHash('sha256').update(String(accountId)).digest('hex').slice(0, 12);
  return `user:${digest}`;
}

function inferProjectKeyFromIssueKey(issueKey) {
  if (typeof issueKey !== 'string') {
    return null;
  }
  const dashIdx = issueKey.indexOf('-');
  if (dashIdx <= 0) {
    return null;
  }
  return issueKey.slice(0, dashIdx);
}

/**
 * Determines whether a Teamwork Graph `JiraWorkItem` is active vs completed
 * ONLY when returned status fields reliably classify completion.
 */
export function classifyTwgWorkItemActiveState(item) {
  if (!item) {
    return { known: false, active: true };
  }

  const categoryKey = item?.status?.statusCategory?.key
    ? String(item.status.statusCategory.key).toLowerCase()
    : null;

  if (categoryKey) {
    return {
      known: true,
      active: categoryKey !== 'done',
    };
  }

  if (item.resolvedAt) {
    return {
      known: true,
      active: false,
    };
  }

  return {
    known: false,
    active: true,
  };
}

/**
 * Normalizes `AtlassianTeam` nodes returned by `atlassianUserInTeams`.
 */
export function normalizeTeamNode(rawTeam) {
  if (!rawTeam || !rawTeam.id) {
    return null;
  }
  return {
    id: String(rawTeam.id),
    displayName: String(rawTeam.displayName || 'Unnamed Team'),
    description: rawTeam.description ? String(rawTeam.description) : null,
    profileUrl: rawTeam.profileUrl ? String(rawTeam.profileUrl) : null,
  };
}

/**
 * Normalizes `JiraWorkItem` nodes returned by `atlassianUserAssignedJiraWorkItems`.
 */
export function normalizeAssignedWorkItem(rawItem, selectedProjectKey = '') {
  if (!rawItem || (!rawItem.id && !rawItem.key)) {
    return null;
  }
  const key = rawItem.key ? String(rawItem.key) : null;
  const projectKey = inferProjectKeyFromIssueKey(key);
  const activeState = classifyTwgWorkItemActiveState(rawItem);
  const isOtherProject =
    Boolean(selectedProjectKey) && Boolean(projectKey) && projectKey !== selectedProjectKey;

  return {
    id: String(rawItem.id || `jira-key:${key}`),
    issueId: rawItem.issueId ? String(rawItem.issueId) : null,
    key,
    projectKey,
    summary: String(rawItem.summary || ''),
    dueAt: rawItem.dueAt || null,
    resolvedAt: rawItem.resolvedAt || null,
    webUrl: rawItem.webUrl ? String(rawItem.webUrl) : null,
    issueType: rawItem.issueType?.name ? String(rawItem.issueType.name) : null,
    status: rawItem.status?.name ? String(rawItem.status.name) : null,
    statusCategory: rawItem.status?.statusCategory?.key
      ? String(rawItem.status.statusCategory.key)
      : null,
    isActive: activeState.active,
    isStatusClassified: activeState.known,
    isOtherProject,
  };
}

/**
 * Computes factual workload evidence counts for one assignee without arbitrary overload thresholds.
 */
export function computeAssigneeWorkload(normalizedWorkItems, hasMore, hadError) {
  const totalAssigned = normalizedWorkItems.length;
  let activeAssigned = 0;
  let otherProjectAssigned = 0;
  let otherProjectActive = 0;
  let unclassifiedStatusCount = 0;

  for (const item of normalizedWorkItems) {
    if (!item.isStatusClassified) {
      unclassifiedStatusCount += 1;
    }
    if (item.isActive) {
      activeAssigned += 1;
    }
    if (item.isOtherProject) {
      otherProjectAssigned += 1;
      if (item.isActive) {
        otherProjectActive += 1;
      }
    }
  }

  return {
    totalAssigned,
    activeAssigned,
    otherProjectAssigned,
    otherProjectActive,
    unclassifiedStatusCount,
    isComplete: !hasMore && !hadError,
    paginationLimited: Boolean(hasMore),
  };
}

/**
 * Deduplicates internal Jira issues into unique assignee entries keyed by `accountId`.
 */
export function collectUniqueAssignees(issues) {
  const byAccountId = new Map();

  for (const issue of issues) {
    const accountId = issue?.internalIdentity?.assigneeAccountId || null;
    if (!accountId) {
      continue;
    }

    if (!byAccountId.has(accountId)) {
      byAccountId.set(accountId, {
        accountId,
        userAri: buildAtlassianUserAri(accountId),
        nodeId: pseudonymizeUserNodeId(accountId),
        displayName: issue.assignee?.displayName || 'Assigned User',
        issues: [],
      });
    }

    byAccountId.get(accountId).issues.push(issue);
  }

  return Array.from(byAccountId.values());
}

/**
 * Builds the normalized, source-attributed Context Graph (`nodes`, `edges`, `issueEnrichments`,
 * `assigneeProfiles`, `workloadSummary`, `availability`) for a project or selected release.
 */
export async function buildReleaseContextGraph({
  project,
  release = null,
  issues = [],
  cloudId = null,
  maxAssignees = DEFAULT_MAX_ASSIGNEES,
  maxWorkItemsPages = DEFAULT_MAX_WORK_ITEMS_PAGES,
  maxTeamsPages = DEFAULT_MAX_TEAMS_PAGES,
  requestGraphFn = null,
}) {
  const nodeMap = new Map();
  const edgeMap = new Map();

  const addNode = (node) => {
    if (node && node.id && !nodeMap.has(node.id)) {
      nodeMap.set(node.id, node);
    }
  };

  const addEdge = (edge) => {
    if (!edge || !edge.from || !edge.to || !edge.relationship) {
      return;
    }
    const edgeKey = `${edge.from}|${edge.relationship}|${edge.to}`;
    if (!edgeMap.has(edgeKey)) {
      edgeMap.set(edgeKey, {
        id: edgeKey,
        ...edge,
      });
    }
  };

  const uniqueAssignees = collectUniqueAssignees(issues);

  if (!cloudId) {
    return {
      availability: {
        status: 'NOT_CONFIGURED',
        reason: 'Forge site cloudId context is missing; Teamwork Graph ARIs cannot be constructed.',
      },
      nodes: [],
      edges: [],
      issueEnrichments: [],
      assigneeProfiles: [],
      workloadSummary: {
        totalAssignees: 0,
        totalAssignedWorkItems: 0,
        totalActiveWorkItems: 0,
        totalOtherProjectWorkItems: 0,
        anyPaginationLimited: false,
      },
    };
  }

  if (issues.length === 0 || uniqueAssignees.length === 0) {
    return {
      availability: {
        status: 'NOT_CONFIGURED',
        reason:
          issues.length === 0
            ? 'No Jira issues in the selected scope to enrich with Teamwork Graph.'
            : 'No assigned Jira issues in the selected scope; skipped Teamwork Graph queries.',
      },
      nodes: [],
      edges: [],
      issueEnrichments: [],
      assigneeProfiles: [],
      workloadSummary: {
        totalAssignees: 0,
        totalAssignedWorkItems: 0,
        totalActiveWorkItems: 0,
        totalOtherProjectWorkItems: 0,
        anyPaginationLimited: false,
      },
    };
  }

  // Add Release root node (JIRA_REST) when scoped to a specific release
  const releaseNodeId = release ? `release:${release.id}` : null;
  if (releaseNodeId) {
    addNode({
      id: releaseNodeId,
      type: 'JiraRelease',
      label: release.name,
      source: 'JIRA_REST',
      metadata: {
        releaseId: String(release.id),
        releaseDate: release.releaseDate || null,
        released: Boolean(release.released),
        archived: Boolean(release.archived),
        projectKey: project.key,
      },
    });
  }

  // Add scoped JiraWorkItem nodes and Release -> Issue edges (JIRA_REST)
  const issueNodeIdByKey = new Map();
  for (const issue of issues) {
    const issueAri = buildJiraWorkItemAri(cloudId, issue.id);
    const issueNodeId = issueAri || `jira-issue:${issue.key}`;
    issueNodeIdByKey.set(issue.key, issueNodeId);

    addNode({
      id: issueNodeId,
      type: 'JiraWorkItem',
      label: `${issue.key}: ${issue.summary}`,
      source: 'JIRA_REST',
      metadata: {
        issueId: issue.id,
        key: issue.key,
        issueAri,
        status: issue.status,
        statusCategory: issue.statusCategory,
        priority: issue.priority,
        dueDate: issue.dueDate,
        issueUrl: issue.issueUrl,
      },
    });

    if (releaseNodeId) {
      addEdge({
        from: releaseNodeId,
        to: issueNodeId,
        relationship: 'RELEASE_INCLUDES_WORK_ITEM',
        source: 'JIRA_REST',
      });
    }
  }

  const boundedAssignees = uniqueAssignees.slice(0, Math.max(1, maxAssignees));
  const assigneesTruncated = uniqueAssignees.length > boundedAssignees.length;
  const twgStartedAt = Date.now();

  let totalQueries = 0;
  let succeededQueries = 0;
  let failedQueries = 0;
  let teamsSucceeded = 0;
  let teamsFailed = 0;
  let workItemsSucceeded = 0;
  let workItemsFailed = 0;
  let permissionDeniedCount = 0;
  let upstreamLimitation = false;
  let lastErrorMessage = null;
  let anyPaginationLimited = assigneesTruncated;

  const assigneeProfiles = [];
  const profileByNodeId = new Map();

  for (const person of boundedAssignees) {
    addNode({
      id: person.nodeId,
      type: 'AtlassianUser',
      label: person.displayName,
      source: 'JIRA_REST',
      metadata: {
        role: 'Assignee',
        scopedIssueCount: person.issues.length,
      },
    });

    for (const issue of person.issues) {
      const issueNodeId = issueNodeIdByKey.get(issue.key);
      if (issueNodeId) {
        addEdge({
          from: issueNodeId,
          to: person.nodeId,
          relationship: 'ASSIGNED_TO_USER',
          source: 'JIRA_REST',
        });
      }
    }

    // Query Teamwork Graph in parallel for this unique user's teams & assigned work items
    const [teamsRes, workItemsRes] = await Promise.all([
      executePaginatedCuratedQuery({
        query: GET_USER_TEAMS_QUERY,
        operationName: 'thelivu_getUserTeams',
        variables: { userId: person.userAri },
        extractConnection: (data) => data?.atlassianUserInTeams || null,
        validateNode: (node) => Boolean(node && typeof node === 'object' && node.id),
        maxPages: maxTeamsPages,
        requestGraphFn,
      }),
      executePaginatedCuratedQuery({
        query: GET_USER_ASSIGNED_WORK_ITEMS_QUERY,
        operationName: 'thelivu_getUserAssignedWorkItems',
        variables: { userId: person.userAri },
        extractConnection: (data) => data?.atlassianUserAssignedJiraWorkItems || null,
        validateNode: (node) => Boolean(node && typeof node === 'object' && (node.id || node.key)),
        maxPages: maxWorkItemsPages,
        requestGraphFn,
      }),
    ]);

    totalQueries += 2;

    if (teamsRes.ok && !teamsRes.partial) {
      succeededQueries += 1;
      teamsSucceeded += 1;
    } else if (teamsRes.partial) {
      succeededQueries += 1;
      failedQueries += 1;
      teamsFailed += 1;
      lastErrorMessage = teamsRes.error?.message || lastErrorMessage;
    } else {
      failedQueries += 1;
      teamsFailed += 1;
      if (teamsRes.error?.code === TWG_ERROR_CODES.PERMISSION_DENIED) {
        permissionDeniedCount += 1;
      }
      lastErrorMessage = teamsRes.error?.message || lastErrorMessage;
    }

    if (workItemsRes.ok && !workItemsRes.partial) {
      succeededQueries += 1;
      workItemsSucceeded += 1;
    } else if (workItemsRes.partial) {
      succeededQueries += 1;
      failedQueries += 1;
      workItemsFailed += 1;
      if (workItemsRes.error?.upstreamLimitation) {
        upstreamLimitation = true;
      }
      lastErrorMessage = workItemsRes.error?.message || lastErrorMessage;
    } else {
      failedQueries += 1;
      workItemsFailed += 1;
      if (workItemsRes.error?.code === TWG_ERROR_CODES.PERMISSION_DENIED) {
        permissionDeniedCount += 1;
      }
      if (workItemsRes.error?.upstreamLimitation) {
        upstreamLimitation = true;
      }
      lastErrorMessage = workItemsRes.error?.message || lastErrorMessage;
    }

    const teams = [];
    const seenTeamIds = new Set();
    for (const rawTeam of teamsRes.nodes) {
      const normalizedTeam = normalizeTeamNode(rawTeam);
      if (!normalizedTeam || seenTeamIds.has(normalizedTeam.id)) {
        continue;
      }
      seenTeamIds.add(normalizedTeam.id);
      teams.push(normalizedTeam);

      addNode({
        id: normalizedTeam.id,
        type: 'AtlassianTeam',
        label: normalizedTeam.displayName,
        source: 'TEAMWORK_GRAPH',
        metadata: {
          description: normalizedTeam.description,
          profileUrl: normalizedTeam.profileUrl,
        },
      });

      addEdge({
        from: person.nodeId,
        to: normalizedTeam.id,
        relationship: 'atlassian_user_is_in_atlassian_team',
        source: 'TEAMWORK_GRAPH',
      });
    }

    const assignedWorkItems = [];
    const seenWorkItemIds = new Set();
    for (const rawItem of workItemsRes.nodes) {
      const normalizedItem = normalizeAssignedWorkItem(rawItem, project.key);
      if (!normalizedItem || seenWorkItemIds.has(normalizedItem.id)) {
        continue;
      }
      seenWorkItemIds.add(normalizedItem.id);
      assignedWorkItems.push(normalizedItem);

      addNode({
        id: normalizedItem.id,
        type: 'JiraWorkItem',
        label: normalizedItem.key
          ? `${normalizedItem.key}: ${normalizedItem.summary}`
          : normalizedItem.summary,
        source: 'TEAMWORK_GRAPH',
        metadata: {
          issueId: normalizedItem.issueId,
          key: normalizedItem.key,
          projectKey: normalizedItem.projectKey,
          status: normalizedItem.status,
          statusCategory: normalizedItem.statusCategory,
          dueAt: normalizedItem.dueAt,
          resolvedAt: normalizedItem.resolvedAt,
          webUrl: normalizedItem.webUrl,
          isOtherProject: normalizedItem.isOtherProject,
        },
      });

      addEdge({
        from: person.nodeId,
        to: normalizedItem.id,
        relationship: 'atlassian_user_assigned_jira_work_item',
        source: 'TEAMWORK_GRAPH',
      });
    }

    const workload = workItemsRes.ok
      ? computeAssigneeWorkload(
          assignedWorkItems,
          workItemsRes.hasMore,
          Boolean(workItemsRes.error || workItemsRes.partial)
        )
      : {
          totalAssigned: null,
          activeAssigned: null,
          otherProjectAssigned: null,
          otherProjectActive: null,
          unclassifiedStatusCount: null,
          isComplete: false,
          paginationLimited: false,
          unavailable: true,
        };

    if (teamsRes.hasMore || workItemsRes.hasMore) {
      anyPaginationLimited = true;
    }

    const profile = {
      assigneeNodeId: person.nodeId,
      displayName: person.displayName,
      scopedIssueKeys: person.issues.map((i) => i.key),
      teams,
      assignedWorkItems,
      workload,
      teamQueryStatus: teamsRes.ok
        ? teamsRes.partial
          ? 'PARTIAL'
          : 'AVAILABLE'
        : teamsRes.error?.code || 'UNAVAILABLE',
      workItemsQueryStatus: workItemsRes.ok
        ? workItemsRes.partial
          ? 'PARTIAL'
          : 'AVAILABLE'
        : workItemsRes.error?.code || 'UNAVAILABLE',
      teamQueryError: teamsRes.error ? teamsRes.error.message : null,
      workItemsQueryError: workItemsRes.error ? workItemsRes.error.message : null,
    };

    assigneeProfiles.push(profile);
    profileByNodeId.set(person.nodeId, profile);
  }

  const issueEnrichments = issues.map((issue) => {
    const accountId = issue?.internalIdentity?.assigneeAccountId || null;
    const assigneeNodeId = accountId ? pseudonymizeUserNodeId(accountId) : null;
    const profile = assigneeNodeId ? profileByNodeId.get(assigneeNodeId) : null;

    return {
      issueKey: issue.key,
      issueId: issue.id,
      issueAri: buildJiraWorkItemAri(cloudId, issue.id),
      summary: issue.summary,
      status: issue.status,
      issueUrl: issue.issueUrl,
      assigneeDisplayName: issue.assignee?.displayName || null,
      assigneeNodeId,
      teams: profile ? profile.teams : [],
      workload: profile ? profile.workload : null,
    };
  });

  // Aggregate factual workload counts across queried assignees.
  // Only mark aggregate workload unavailable when EVERY assignee's work-item retrieval
  // failed completely (`workload.unavailable === true`); partial recoveries keep recovered totals.
  const allWorkItemsUnavailable =
    assigneeProfiles.length > 0 &&
    workItemsFailed > 0 &&
    assigneeProfiles.every((p) => Boolean(p.workload?.unavailable));
  const workloadSummary = {
    totalAssignees: assigneeProfiles.length,
    totalAssignedWorkItems: allWorkItemsUnavailable
      ? null
      : assigneeProfiles.reduce(
          (sum, p) => sum + (typeof p.workload.totalAssigned === 'number' ? p.workload.totalAssigned : 0),
          0
        ),
    totalActiveWorkItems: allWorkItemsUnavailable
      ? null
      : assigneeProfiles.reduce(
          (sum, p) => sum + (typeof p.workload.activeAssigned === 'number' ? p.workload.activeAssigned : 0),
          0
        ),
    totalOtherProjectWorkItems: allWorkItemsUnavailable
      ? null
      : assigneeProfiles.reduce(
          (sum, p) =>
            sum + (typeof p.workload.otherProjectAssigned === 'number' ? p.workload.otherProjectAssigned : 0),
          0
        ),
    anyPaginationLimited,
    anyIncompleteWorkload: workItemsFailed > 0 || anyPaginationLimited,
    unavailable: allWorkItemsUnavailable,
    assigneesTruncated,
  };

  const querySummary = {
    teamsSucceeded,
    teamsFailed,
    workItemsSucceeded,
    workItemsFailed,
    paginationLimited: anyPaginationLimited,
  };

  let availability;
  if (succeededQueries === 0 && failedQueries > 0) {
    availability = {
      status: 'UNAVAILABLE',
      reason:
        permissionDeniedCount === totalQueries
          ? 'Teamwork Graph permissions are missing or not yet approved by an Organization Administrator.'
          : lastErrorMessage || 'Teamwork Graph requests failed.',
      upstreamLimitation,
      querySummary,
    };
  } else if (failedQueries > 0 || anyPaginationLimited) {
    availability = {
      status: 'PARTIAL',
      reason:
        failedQueries > 0
          ? lastErrorMessage || 'Some Teamwork Graph queries failed or lacked permissions.'
          : 'Results reached the Teamwork Graph pagination safety cap.',
      upstreamLimitation,
      querySummary,
    };
  } else {
    availability = {
      status: 'AVAILABLE',
      reason: null,
      upstreamLimitation: false,
      querySummary,
    };
  }

  console.info(
    `[TWG Summary] status=${availability.status} project=${project?.key || 'unknown'} assignees=${boundedAssignees.length} teams=${teamsSucceeded}/${teamsSucceeded + teamsFailed} workItems=${workItemsSucceeded}/${workItemsSucceeded + workItemsFailed} capped=${anyPaginationLimited} upstreamLimitation=${upstreamLimitation} durationMs=${Date.now() - twgStartedAt}`
  );

  return {
    availability,
    nodes: Array.from(nodeMap.values()),
    edges: Array.from(edgeMap.values()),
    issueEnrichments,
    assigneeProfiles,
    workloadSummary,
  };
}
