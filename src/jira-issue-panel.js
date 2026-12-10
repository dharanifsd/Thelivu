/**
 * THELIVU Jira Issue Panel Forge Resolver
 *
 * - Preserves `fetchLabels` (existing Phase 1 resolver interface).
 * - Preserves `getIssueRiskContext` (Phase 2 deterministic risk evaluation).
 * - Adds `getIssueContextGraph` (Phase 3C Teamwork Graph enrichment for the issue assignee).
 */

import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { toResolverFailure } from './services/jiraClient.js';
import {
  fetchSingleIssueInternal,
  fetchSingleIssueRiskContext,
} from './services/jiraService.js';
import { buildReleaseContextGraph } from './services/teamworkGraphService.js';

const resolver = new Resolver();

resolver.define('fetchLabels', async (req) => {
  const key = req.context.extension.issue.key;

  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=labels`);

  const data = await res.json();

  const label = data.fields.labels;
  if (label == undefined) {
    console.warn(`${key}: Failed to find labels`);
    return [];
  }

  return label;
});

resolver.define('getIssueRiskContext', async (req) => {
  try {
    const key = req?.context?.extension?.issue?.key;
    const result = await fetchSingleIssueRiskContext({
      issueKey: key,
      reqContext: req.context,
    });
    return {
      ok: true,
      ...result,
    };
  } catch (error) {
    return toResolverFailure(error);
  }
});

resolver.define('getIssueContextGraph', async (req) => {
  try {
    const key = req?.context?.extension?.issue?.key;
    const { cloudId, issue } = await fetchSingleIssueInternal({
      issueKey: key,
      reqContext: req.context,
    });

    const graph = await buildReleaseContextGraph({
      project: { key: issue.projectKey },
      release: null,
      issues: [issue],
      cloudId,
    });

    return {
      ok: true,
      ...graph,
    };
  } catch (error) {
    return toResolverFailure(error);
  }
});

export const handler = resolver.getDefinitions();
