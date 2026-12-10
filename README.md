# Activation List

A shared, live-updating driver activation list. Each day has three sections (Base fleet, Trips, Disposal) with a required driver count. Everyone sees edits instantly, plus a colored outline with a name tag on the cell each person has selected.

It runs with no setup in **demo mode**: data is saved in your browser only. Open it in two tabs with different names to try the live collaboration. To share it with your team, set up Firebase (below).

## Daily use

| Action | How |
|---|---|
| Select a cell | Click it, or use the arrow keys / Tab |
| Edit a cell | Just start typing, or double-click / Enter. Enter saves and moves down, Esc cancels |
| Times | Type `700` or `1930`; they become `07:00` / `19:30` |
| Mark a cell | Toolbar buttons, or **Alt+1** green (done / on time), **Alt+2** yellow (changed), **Alt+3** red (problem), **Alt+0** clear |
| Last-minute cancellation | Select the driver → **Replace driver**. The old name stays crossed out, the cell turns yellow, the reason goes in the note |
| Required count | Edit the number next to each section title. The counter turns red when short |
| Import the poll | **Import from sheet** → select the rows in the sheet (header row included), copy, paste. Columns like *Date, Driver Type, Driver Name, Driver Mobile Number, Vehicle Number, Start Time, End Time, Status* are recognised automatically; vehicle source, vehicle type and IU number are skipped. It keeps only the day you're on and `Active` rows (both changeable), then shows a preview |
| Shifts | Drivers are grouped by shift (start – end time), like the sheet |
| Grooming | Mark the Grooming cell green, or the driver's name green as in the sheet; both count as groomed |
| History | The Activity panel shows who changed what, and when |

Past days are deleted automatically after 4 days (`RETAIN_DAYS` in `js/config.js`).

## Firebase setup (free, about 15 minutes)

1. Go to <https://console.firebase.google.com> → **Add project**. The free Spark plan is enough; you can turn Google Analytics off.
2. **Project settings → Your apps → Web (`</>`)** → register an app. Copy the `firebaseConfig` object into `js/config.js` (replace `null`).
3. **Build → Authentication → Get started → Email/Password → Enable.** Then in the **Users** tab, **Add user** for each team member (email + a password you give them).
4. **Build → Firestore Database → Create database** (pick a nearby region, start in *production mode*). Open the **Rules** tab, paste in `firestore.rules`, put your team's emails in the list, and **Publish**.
5. **Build → Realtime Database → Create database** (same region, *locked mode*). Open **Rules**, paste in `database.rules.json`, **Publish**. Make sure `databaseURL` is in your config (copy it from the top of the Realtime Database page if it's missing).
6. If you host on GitHub Pages: **Authentication → Settings → Authorized domains → Add domain** → `danstack1.github.io`.

The values in `firebaseConfig` are not secret; the rules in steps 4–5 are what keep the data private. To add or remove someone later, add or remove them in Authentication **and** in the email list in the Firestore rules.

## Hosting

Either works. It's plain HTML/JS with no build step.

- **GitHub Pages (set up):** every push to `main` runs `.github/workflows/pages.yml`, which publishes the site to `https://danstack1.github.io/websiteWorkshop/`. One-time setup: repo **Settings → Pages → Source: GitHub Actions**. You can also re-run it by hand from the **Actions** tab ("Deploy website" → Run workflow).
- **Firebase Hosting:** `npm install -g firebase-tools`, `firebase login`, `firebase use --add` (pick your project), `firebase deploy`. That also publishes both rules files.

## Files

- `index.html`, `css/app.css`: page and styles
- `js/app.js`: the list, editing, colors, replace, activity log, live outlines
- `js/import.js`: paste-from-Google-Sheets import
- `js/store-firebase.js` / `js/store-local.js`: Firebase storage / demo-mode storage
- `js/config.js`: your Firebase config and how many days to keep
