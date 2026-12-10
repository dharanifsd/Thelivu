import React from 'react';
import { handleJiraLinkClick, resolveJiraBrowseUrl } from '../utils/jiraNavigation';

/**
 * Splits a plain text segment into React elements, linking verified Jira issue keys
 * (present in `validIssueKeysSet`) when `siteUrl` allows resolving a Jira browse URL.
 */
function renderTextWithIssueKeys(text, validIssueKeysSet, siteUrl, keyPrefix) {
  if (!text) return null;
  if (!validIssueKeysSet || validIssueKeysSet.size === 0) {
    return text;
  }

  const issuePattern = /\b([A-Z][A-Z0-9]+-\d+)\b/g;
  const nodes = [];
  let lastIndex = 0;
  let match;
  let matchIdx = 0;

  while ((match = issuePattern.exec(text)) !== null) {
    const [fullKey] = match;
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const href = validIssueKeysSet.has(fullKey)
      ? resolveJiraBrowseUrl(null, fullKey, siteUrl)
      : null;

    if (href) {
      nodes.push(
        <a
          key={`${keyPrefix}-k-${matchIdx}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="tl-issue-key tl-issue-link tl-issue-link--inline"
          onClick={(event) => handleJiraLinkClick(event, href)}
        >
          {fullKey}
        </a>
      );
    } else if (validIssueKeysSet.has(fullKey)) {
      nodes.push(
        <span key={`${keyPrefix}-s-${matchIdx}`} className="tl-issue-key tl-issue-link--inline">
          {fullKey}
        </span>
      );
    } else {
      nodes.push(fullKey);
    }

    lastIndex = match.index + fullKey.length;
    matchIdx += 1;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

/**
 * Renders lightweight inline markdown (`**bold**`, `` `code` ``) and verified Jira issue keys
 * safely without `dangerouslySetInnerHTML`.
 */
function renderInlineMarkdown(line, validIssueKeysSet, siteUrl, lineKey) {
  const tokenPattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  const parts = String(line || '').split(tokenPattern);

  return parts.map((part, idx) => {
    const segKey = `${lineKey}-${idx}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={segKey}>
          {renderTextWithIssueKeys(part.slice(2, -2), validIssueKeysSet, siteUrl, segKey)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      const inner = part.slice(1, -1);
      if (validIssueKeysSet?.has(inner)) {
        return (
          <React.Fragment key={segKey}>
            {renderTextWithIssueKeys(inner, validIssueKeysSet, siteUrl, segKey)}
          </React.Fragment>
        );
      }
      return (
        <code key={segKey} className="tl-ai-inline-code">
          {inner}
        </code>
      );
    }
    return (
      <React.Fragment key={segKey}>
        {renderTextWithIssueKeys(part, validIssueKeysSet, siteUrl, segKey)}
      </React.Fragment>
    );
  });
}

/**
 * Lightweight, XSS-safe Markdown block renderer for THELIVU AI Analyst answers.
 * Supports headings, bullet/numbered lists, paragraphs, bold, inline code, and clickable Jira keys.
 */
export function MarkdownText({ content, validIssueKeys = [], siteUrl }) {
  const raw = typeof content === 'string' ? content.trim() : '';
  if (!raw) {
    return null;
  }

  const validIssueKeysSet = new Set(Array.isArray(validIssueKeys) ? validIssueKeys : []);
  const lines = raw.split(/\r?\n/);
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i += 1;
      continue;
    }

    // Markdown headings (### Heading)
    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      blocks.push(
        <h5 key={`h-${i}`} className="tl-ai-md-heading">
          {renderInlineMarkdown(headingMatch[1], validIssueKeysSet, siteUrl, `h-${i}`)}
        </h5>
      );
      i += 1;
      continue;
    }

    // Unordered bullet list (- item or * item)
    if (/^[-*]\s+/.test(line)) {
      const items = [];
      const start = i;
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${start}`} className="tl-ai-md-list">
          {items.map((item, idx) => (
            <li key={`li-${start}-${idx}`}>
              {renderInlineMarkdown(item, validIssueKeysSet, siteUrl, `li-${start}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Numbered list (1. item)
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      const start = i;
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${start}`} className="tl-ai-md-list">
          {items.map((item, idx) => (
            <li key={`oli-${start}-${idx}`}>
              {renderInlineMarkdown(item, validIssueKeysSet, siteUrl, `oli-${start}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (collect consecutive non-empty plain lines)
    const paraLines = [];
    const start = i;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{1,4}\s+/.test(lines[i].trim()) &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${start}`} className="tl-ai-md-para">
        {renderInlineMarkdown(paraLines.join(' '), validIssueKeysSet, siteUrl, `p-${start}`)}
      </p>
    );
  }

  return <div className="tl-ai-markdown">{blocks}</div>;
}
