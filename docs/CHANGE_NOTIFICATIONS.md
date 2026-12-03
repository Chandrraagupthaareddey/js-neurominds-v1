# Change notifications (email + PDF whenever the website is edited)

Every time someone saves content in the admin (text, doctors, articles, settings, photos), an email goes to:

- the clinic owner — `jsneurominds5@gmail.com`
- the person who made the change (their Google email, taken from the save)
- the maintainer — `tcgr.8553665381@gmail.com`
- anyone in the optional `NOTIFY_TO` list

The email shows **who changed what (old value → new value)**, whether the change is **LIVE / still pending / BUILD FAILED**, and has a **PDF copy attached**. The PDF is also kept in the Drive folder *JS Neurominds — change reports*, and every change is a row in the Google Sheet *JS Neurominds — Website change log* (both created automatically in the clinic Google account).

Cost: free (GitHub Actions minutes + the clinic Gmail's daily quota, about 100 recipients/day ≈ 30 edits/day).

## How it works

```
Admin "Save" → commit on GitHub → Cloudflare rebuilds the site (≈2 min)
                     └→ GitHub Action "Notify content change"
                          1. reads the commit: field-by-field old → new
                          2. waits until Cloudflare is done AND the live page shows the new text
                          3. calls the Apps Script web app → email + PDF + Drive copy + Sheet row
```

If the build fails the email says so in red — the old version is still on the site and nothing is lost.

## In the admin

A small pill at the bottom-right of admin.neurominds.in shows the same status live: orange *Publishing your change…*, green *Live on the website*, red *Publish failed* (click it to refresh; the red one links to the build log). It needs no setup beyond deploying the gateway.

## One-time setup (≈5 minutes)

1. **Apps Script** (signed in as the clinic account, `jsneurominds5@gmail.com`): open the project that holds `gas-public-api` and copy in the new file `ChangeNotifyService.gs` plus the updated `Router.gs` (one new `case 'notifyContentChange'` line). 
2. In the editor pick the function **`setupChangeNotify`** → Run → *Review permissions* → Allow (Mail, Drive, Sheets). Open **Execution log**: it prints the **NOTIFY_SECRET** and the change-log sheet link.
3. **Deploy → Manage deployments → ✏️ → Version: New version → Deploy** (keep *Execute as: Me*, *Who has access: Anyone*). Copy the **Web app URL** ending in `/exec`.
4. **GitHub → repo → Settings → Secrets and variables → Actions**:
   - *Secrets*: `NOTIFY_URL` = the `/exec` URL, `NOTIFY_SECRET` = the secret from step 2.
   - *Variables* (optional): `NOTIFY_TO` = extra emails, comma separated.
5. Test: Actions → **Notify content change** → *Run workflow* (leave the boxes blank). You should get an email within ~1 minute (it reports the latest content change).

Optional sanity check of the mailer alone: run `_testChangeNotify` in the Apps Script editor.

## Day to day

Nothing to do. To resend a report for older changes: Actions → Notify content change → Run workflow → fill *from* / *to* commit ids.

## Troubleshooting

| Symptom | Fix |
|---|---|
| No email, job is green | `NOTIFY_URL` / `NOTIFY_SECRET` not set (the job summary says "email skipped"). |
| Job fails with `FORBIDDEN` | The secret in GitHub differs from the Script Property `NOTIFY_SECRET`. |
| Job fails with `NOT_CONFIGURED` | Run `setupChangeNotify()` (step 2). |
| `QUOTA` | Gmail daily limit reached; it resets within 24 h. |
| Email says "not visible yet" | The site was still caching; refresh in a few minutes. If it stays old, check Cloudflare → Workers & Pages → js-neurominds-v1 → Deployments. |
| Email says "BUILD FAILED" | Open the failed deployment log in Cloudflare; the most recent edit is easy to undo from the GitHub commit history linked in the email. |

Privacy: reports contain website content only — never visitor data, bookings or patient information.
