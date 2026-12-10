/**
 * THELIVU Deterministic Risk Explainability & Report Formatting Helpers (Phase 4C)
 *
 * Maps each deterministic Jira risk rule to transparent rule triggers, supporting issue
 * fields, delivery impact statements, and copyable management report Markdown.
 */

const RULE_EXPLAINABILITY_CATALOG = {
  OVERDUE_ISSUE: {
    ruleLabel: 'Rule 1 — Overdue Unresolved Work',
    triggerCondition: 'Issue is unresolved and its Jira target due date is strictly earlier than today.',
    deliveryImpact:
      'Committed milestone or release scope has slipped past its scheduled date without resolution.',
  },
  UNASSIGNED_CRITICAL_WORK: {
    ruleLabel: 'Rule 2 — Unassigned High-Priority Work',
    triggerCondition: 'Issue is unresolved with High or Highest priority and has no assigned owner.',
    deliveryImpact:
      'Critical scope has no accountable engineering owner, increasing coordination delay risk.',
  },
  BLOCKED_WORK: {
    ruleLabel: 'Rule 3 — Dependency Blocker Detected',
    triggerCondition:
      'Issue is unresolved and has an inward blocking link indicating another Jira issue blocks completion.',
    deliveryImpact:
      'Downstream implementation and release verification cannot complete until upstream blocker(s) resolve.',
  },
  INCOMPLETE_RELEASE_SCOPE: {
    ruleLabel: 'Rule 4 — Incomplete Release Scope',
    triggerCondition:
      'Unresolved issue is still assigned to the selected target release via Jira fixVersions.',
    deliveryImpact:
      'Unfinished work remains targeted for release cut and must either finish or be re-targeted.',
  },
  MISSING_DELIVERY_DATE: {
    ruleLabel: 'Rule 5 — Critical Work Missing Due Date',
    triggerCondition:
      'Unresolved Highest/Critical/Blocker issue has no Jira dueDate configured.',
    deliveryImpact:
      'Schedule readiness cannot be objectively tracked against the release target date.',
  },
};

/**
 * Enriches a deterministic risk finding with transparent rule logic and supporting Jira fields.
 */
export function enrichRiskWithExplanation(risk, issues = []) {
  if (!risk) return null;
  const issue = (Array.isArray(issues) ? issues : []).find(
    (item) => item && item.key === risk.issueKey
  );
  const catalog = RULE_EXPLAINABILITY_CATALOG[risk.type] || {
    ruleLabel: risk.type || 'Deterministic Risk Rule',
    triggerCondition: risk.description || 'Evaluated by THELIVU deterministic risk engine.',
    deliveryImpact: 'Potential release readiness impact detected from Jira issue state.',
  };

  return {
    ...risk,
    ruleLabel: catalog.ruleLabel,
    triggerCondition: catalog.triggerCondition,
    whyTriggered: risk.description,
    deliveryImpact: catalog.deliveryImpact,
    correctiveAction: risk.recommendedAction,
    source: 'JIRA_REST (Deterministic)',
    supportingFields: issue
      ? {
          status: issue.status || 'Unknown',
          priority: issue.priority || 'Unset',
          dueDate: issue.dueDate || 'Not set',
          assignee: issue.assignee?.displayName || 'Unassigned',
          fixVersions: Array.isArray(issue.fixVersions)
            ? issue.fixVersions.map((fv) => fv.name).filter(Boolean)
            : [],
        }
      : null,
  };
}

/**
 * Formats a generated Phase 4C Management Release Report into crisp Markdown
 * for copying into Slack, Confluence, Jira, or executive status updates.
 */
export function formatManagementReportMarkdown(report, generatedAt = null) {
  if (!report) return '';
  const projectLabel = report.projectInfo
    ? `${report.projectInfo.name} (${report.projectInfo.key})`
    : 'Unknown Project';
  const releaseLabel = report.releaseInfo?.name || 'All Releases';
  const releaseDate = report.releaseInfo?.target || report.releaseInfo?.releaseDate || 'Not set';
  const p = report.deliveryProgress || {};

  const lines = [
    `# THELIVU Release Report — ${projectLabel} · ${releaseLabel}`,
    generatedAt ? `_Generated: ${generatedAt}_` : '',
    `- **Overall Assessment:** ${report.overallAssessment}`,
    `- **Target Release Date:** ${releaseDate}`,
    `- **Delivery Progress:** ${p.resolvedCount ?? 0}/${p.totalIssues ?? 0} resolved (${p.completionPercent ?? 0}%) · ${p.unresolvedCount ?? 0} unresolved (${p.unassignedUnresolvedCount ?? 0} unassigned)`,
    '',
    '## Executive Summary',
    report.executiveOverview || '',
    report.assessmentRationale ? `> Rationale: ${report.assessmentRationale}` : '',
    '',
    '## Critical & High-Priority Unresolved Work',
  ];

  const critHigh = Array.isArray(report.criticalHighUnresolvedWork)
    ? report.criticalHighUnresolvedWork
    : [];
  if (critHigh.length === 0) {
    lines.push('- None in current scope.');
  } else {
    for (const item of critHigh) {
      lines.push(
        `- **${item.key}** (${item.priority} · ${item.status} · Owner: ${
          item.assigneeDisplayName || 'Unassigned'
        } · Due: ${item.dueDate || 'Not set'}): ${item.summary}`
      );
    }
  }

  lines.push('', '## Main Delivery Risks (Deterministic)');
  const risks = Array.isArray(report.mainDeliveryRisks) ? report.mainDeliveryRisks : [];
  if (risks.length === 0) {
    lines.push('- No deterministic delivery risks detected.');
  } else {
    for (const r of risks) {
      lines.push(`- **[${r.severity}] ${r.issueKey}** (${r.type}): ${r.description}`);
    }
  }

  const org = report.organizationalContextSignals || {};
  lines.push(
    '',
    `## Organizational Context Signals (${org.availabilityStatus || 'NOT_CONFIGURED'})`
  );
  if (!org.signals || org.signals.length === 0) {
    lines.push(
      org.availabilityReason
        ? `- ${org.availabilityReason}`
        : '- No organizational context signals triggered.'
    );
  } else {
    for (const s of org.signals) {
      lines.push(`- **${s.title}** [${s.source}]: ${s.description}`);
    }
  }

  lines.push('', '## Top Recommended Actions (Advisory — Not Executed)');
  const recs = Array.isArray(report.topRecommendations) ? report.topRecommendations : [];
  if (recs.length === 0) {
    lines.push('- No immediate corrective actions required.');
  } else {
    recs.forEach((rec, i) => {
      const keys = (rec.relatedIssueKeys || []).join(', ');
      lines.push(
        `${i + 1}. **[${rec.priority}]** ${rec.action}${keys ? ` (${keys})` : ''} — _Benefit:_ ${
          rec.expectedDeliveryBenefit
        }`
      );
    });
  }

  const comp = report.dataCompleteness || {};
  lines.push('', '## Data Completeness & Limitations');
  if (comp.limitations && comp.limitations.length > 0) {
    for (const lim of comp.limitations) {
      lines.push(`- ${lim}`);
    }
  } else {
    lines.push('- All queried Jira and Teamwork Graph sources completed cleanly.');
  }

  lines.push(
    '',
    `**Sources:** ${(comp.sources || ['JIRA_REST']).join(', ')} | **Referenced Issues:** ${
      (report.evidenceReferences?.issueKeys || []).join(', ') || 'None'
    }`
  );

  return lines.filter((line) => line !== undefined && line !== null).join('\n');
}
