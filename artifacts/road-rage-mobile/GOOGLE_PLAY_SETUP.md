# Automated Google Play Submission Setup

One-time setup to make `eas submit --platform android` work without any manual APK uploads.

## What this gives you

After this setup, every Android production build can be submitted to the Play Store with a single command:

```bash
eas submit --platform android --id <buildId>
# or to submit the latest build automatically:
eas submit --platform android --latest
```

No more downloading APKs from expo.dev and uploading them by hand.

---

## Step 1 — Link Google Play to a Google Cloud project

1. Go to [Google Play Console](https://play.google.com/console) → **Setup** → **API access**
2. Click **Link to a Google Cloud Project** (create a new one if prompted — name it something like `road-rage-play-api`)
3. Click **Learn how to create service accounts** — this opens Google Cloud Console

## Step 2 — Create a Service Account in Google Cloud Console

1. In Google Cloud Console, go to **IAM & Admin** → **Service Accounts**
2. Click **Create Service Account**
   - Name: `eas-submit`
   - Description: `EAS automated Play Store submissions`
3. Click **Create and Continue** → skip role assignment → **Done**
4. Click on the newly created service account → **Keys** tab → **Add Key** → **Create new key** → **JSON**
5. Download the JSON key file — keep it safe, you only get one download

## Step 3 — Grant the service account access in Play Console

1. Back in Google Play Console → **Setup** → **API access**
2. Find the service account you just created and click **Grant access**
3. Set the permission level to **Release Manager** (at minimum, needs "Releases" → "Manage production releases")
4. Click **Apply** → **Invite user** to confirm

## Step 4 — Place the key file in the project

Put the downloaded JSON key at:

```
artifacts/road-rage-mobile/google-play-service-account.json
```

This file is already in `.gitignore` — it will never be committed. For CI/CD, store the file contents as a secret and write it to this path during the build step.

## Step 5 — Test the setup

```bash
cd artifacts/road-rage-mobile

# Build a production AAB (if you don't already have a build ID):
pnpm eas:build:production

# Submit it (use the build ID printed at the end of the build step,
# or --latest to pick up the most recent build automatically):
eas submit --platform android --latest
```

EAS reads `serviceAccountKeyPath` from `eas.json` (already configured to point at `./google-play-service-account.json`) and pushes the AAB to the **internal** track on Play Console automatically.

---

## Alternative: store the key in EAS instead of a local file

If you prefer not to manage the JSON file locally or in CI secrets, you can store it directly on EAS:

```bash
eas credentials --platform android
# Choose "Set up Google Service Account Key" and paste the JSON
```

Once stored in EAS, delete the `serviceAccountKeyPath` line from `eas.json` — EAS will use the cloud-stored key automatically.

---

## Troubleshooting

| Error | Fix |
|---|---|
| `Permission denied` | Check the service account has **Release Manager** role in Play Console |
| `Service account key not found` | Confirm the file exists at `./google-play-service-account.json` |
| `The package does not exist` | The app must have at least one manual upload before automated submissions work (Play Console requirement for first-time apps) |
| `Draft release` | If the internal track requires manual promotion, promote once in Play Console; future submissions auto-promote within the same track |
