# CDN outage issue assignee

The nightly **Avatar CDN Reachability Check** can automatically assign a newly
opened CDN outage issue to the on-call person. Configure the repository Actions
variable once, then use its built-in smoke test to confirm GitHub accepted it.

## Configure the variable

1. Open the repository on GitHub.
2. Go to **Settings → Secrets and variables → Actions → Variables**.
3. Create a repository variable named `CDN_ALERT_ASSIGNEE`.
4. Set it to one or more comma-separated GitHub usernames, with no `@` prefix.
   For example: `octocat` or `octocat,monalisa`.
5. Ensure every listed account has permission to be assigned to issues in this
   repository.

This is an Actions **variable**, not an Actions secret. The workflow passes it
to GitHub only while creating an outage issue.

## Verify the wiring

After configuring or changing the value:

1. Open **Actions → Avatar CDN Reachability Check → Run workflow**.
2. Set **Create and immediately close a test issue to verify
   CDN_ALERT_ASSIGNEE** to `true`.
3. Run the workflow from the intended branch.
4. Open the `Verify CDN issue assignee configuration` step. It succeeds only
   when GitHub reports every configured username on the temporary issue.

The smoke test creates a clearly titled `CDN alert assignee smoke test` issue
and immediately closes it. If the variable is blank, a username is invalid, or
GitHub does not retain the assignment, the step fails visibly. A post-creation
assignment mismatch names the affected usernames. The test does not need a CDN
failure and does not create a real `cdn-outage` alert.

## Expected operational behavior

On a scheduled or manually triggered CDN failure, the workflow reads
`CDN_ALERT_ASSIGNEE` and assigns each listed username to a **new** CDN outage
issue. Leave the variable unset only if outage issues should intentionally be
created without an assignee.
