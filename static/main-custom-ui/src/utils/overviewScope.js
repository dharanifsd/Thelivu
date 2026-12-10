/**
 * Overview Scope & Readiness Snapshot Helpers
 *
 * Computes a high-hierarchy overview summary strictly from live Jira REST
 * and Teamwork Graph state without fabricating zero counts when API calls fail.
 */

function isIssueResolved(issue) {
  if (!issue) {
    return false;
  }
  if (issue.resolution !== null && issue.resolution !== undefined && issue.resolution !== '') {
    return true;
  }
  if (
    typeof issue.statusCategory === 'string' &&
    issue.statusCategory.toLowerCase() === 'done'
  ) {
    return true;
  }
  return false;
}

/**
 * Derives an honest, evidence-backed summary for the top Overview scope strip.
 *
 * @param {object} params
 * @param {object|null} params.selectedProject Active Jira project object
 * @param {string} params.selectedReleaseId Active release id or `'all'`
 * @param {object|null} params.selectedReleaseObj Active release object when scoped
 * @param {Array} params.releaseCards Normalized release cards from buildLiveReleaseCards
 * @param {Array} params.scopedIssues Jira issues currently matching project/release scope
 * @param {boolean} params.issuesLoading Whether Jira issues are currently loading
 * @param {object|null} params.issuesError Error object if Jira issues failed to load
 * @param {boolean} params.releasesLoading Whether Jira versions are currently loading
 * @param {object|null} params.releasesError Error object if Jira versions failed to load
 * @param {object|null} params.contextGraph Normalized Teamwork Graph response
 * @param {boolean} params.contextGraphLoading Whether Teamwork Graph is loading
 * @param {object|null} params.contextGraphError Error object if Teamwork Graph resolver failed
 * @returns {object}
 */
export function buildOverviewScopeSummary({
  selectedProject = null,
  selectedReleaseId = 'all',
  selectedReleaseObj = null,
  releaseCards = [],
  scopedIssues = [],
  issuesLoading = false,
  issuesError = null,
  releasesLoading = false,
  releasesError = null,
  contextGraph = null,
  contextGraphLoading = false,
  contextGraphError = null,
}) {
  const projectLabel = selectedProject
    ? selectedProject.name
      ? `${selectedProject.key} — ${selectedProject.name}`
      : selectedProject.key
    : 'No project selected';

  const isSingleRelease = selectedReleaseId && selectedReleaseId !== 'all';
  const releaseLabel = isSingleRelease
    ? selectedReleaseObj?.name || 'Selected Release'
    : 'All Project Releases';

  let releaseMeta = '';
  if (releasesError) {
    releaseMeta = 'Releases unavailable';
  } else if (releasesLoading) {
    releaseMeta = 'Loading project versions...';
  } else if (isSingleRelease && selectedReleaseObj) {
    releaseMeta = selectedReleaseObj.releaseDate
      ? `Target date: ${selectedReleaseObj.releaseDate}`
      : 'No release date configured';
  } else {
    releaseMeta = `${releaseCards.length} release(s) in project`;
  }

  // Compute deterministic Release Readiness badge without hiding API failures
  let readinessLabel = 'Unknown';
  let readinessTone = 'Neutral';

  if (releasesError || issuesError) {
    readinessLabel = 'Data Unavailable';
    readinessTone = 'Blocked';
  } else if (releasesLoading || issuesLoading) {
    readinessLabel = 'Evaluating...';
    readinessTone = 'Info';
  } else if (isSingleRelease) {
    const matchedCard = releaseCards.find(
      (card) => String(card.id) === String(selectedReleaseId)
    );
    readinessLabel = matchedCard?.status || 'Unknown';
    readinessTone = matchedCard?.status || 'Neutral';
  } else if (releaseCards.length === 0) {
    readinessLabel = 'No Releases Configured';
    readinessTone = 'Neutral';
  } else {
    const activeCards = releaseCards.filter((card) => !card.archived && !card.released);
    if (activeCards.some((card) => card.status === 'Blocked')) {
      readinessLabel = 'Blocked Releases Present';
      readinessTone = 'Blocked';
    } else if (activeCards.some((card) => card.status === 'At Risk')) {
      readinessLabel = 'Attention Required';
      readinessTone = 'At Risk';
    } else {
      readinessLabel = 'All Releases Ready';
      readinessTone = 'Ready';
    }
  }

  // Compute Resolved vs Total Issues safely (never emit 0/0 when API errored)
  let issueProgressValue = '—';
  let issueProgressDetail = 'Unable to retrieve Jira issues';
  if (issuesError) {
    issueProgressValue = '—';
    issueProgressDetail = 'Issue data unavailable';
  } else if (issuesLoading) {
    issueProgressValue = '...';
    issueProgressDetail = 'Counting scoped Jira issues...';
  } else {
    const total = Array.isArray(scopedIssues) ? scopedIssues.length : 0;
    const resolved = Array.isArray(scopedIssues)
      ? scopedIssues.filter(isIssueResolved).length
      : 0;
    const unresolved = total - resolved;
    issueProgressValue = `${resolved} / ${total}`;
    issueProgressDetail =
      total === 0
        ? 'No issues in active scope'
        : `${unresolved} unresolved in active scope`;
  }

  // Compute Teamwork Graph organizational context availability badge
  let twgLabel = 'TEAMWORK GRAPH NOT CONFIGURED';
  if (contextGraphLoading) {
    twgLabel = 'Syncing Context...';
  } else if (contextGraphError) {
    twgLabel = 'TEAMWORK GRAPH UNAVAILABLE';
  } else {
    const status = contextGraph?.availability?.status || 'NOT_CONFIGURED';
    const map = {
      AVAILABLE: 'LIVE TEAMWORK GRAPH',
      PARTIAL: 'PARTIAL GRAPH DATA',
      UNAVAILABLE: 'TEAMWORK GRAPH UNAVAILABLE',
      NOT_CONFIGURED: 'TEAMWORK GRAPH NOT CONFIGURED',
    };
    twgLabel = map[status] || 'TEAMWORK GRAPH NOT CONFIGURED';
  }

  return {
    projectLabel,
    releaseLabel,
    releaseMeta,
    readinessLabel,
    readinessTone,
    issueProgressValue,
    issueProgressDetail,
    twgLabel,
    twgTone: contextGraphLoading ? 'Info' : twgLabel,
  };
}
