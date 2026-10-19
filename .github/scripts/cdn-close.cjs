'use strict';

/**
 * Close every open avatar CDN outage issue after a successful reachability
 * check. Kept outside the workflow YAML so the exact production logic can be
 * exercised by the regression tests.
 */
async function runCdnCloseScript({ github, context }) {
  const LABEL = 'cdn-outage';
  const TITLE_PREFIX = '\u{1F534} Avatar CDN URLs unreachable';

  const { data: searchResult } = await github.rest.search.issuesAndPullRequests({
    q: `repo:${context.repo.owner}/${context.repo.repo} label:${LABEL} state:open`,
    per_page: 100,
  });

  const today = new Date().toISOString().slice(0, 10);
  const closedIssueNumbers = [];

  for (const issue of searchResult.items.filter(i => i.title.startsWith(TITLE_PREFIX))) {
    await github.rest.issues.createComment({
      owner: context.repo.owner,
      repo: context.repo.repo,
      issue_number: issue.number,
      body: `\u2705 All avatar CDN URLs passed on **${today}**. Closing automatically.`,
    });
    await github.rest.issues.update({
      owner: context.repo.owner,
      repo: context.repo.repo,
      issue_number: issue.number,
      state: 'closed',
    });
    console.log(`Closed issue #${issue.number}`);
    closedIssueNumbers.push(issue.number);
  }

  return closedIssueNumbers;
}

module.exports = { runCdnCloseScript };