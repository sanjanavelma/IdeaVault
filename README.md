# 💡 IdeaVault

A fast, playful brain-dump and idea prioritizer. It's pure HTML, CSS and vanilla JS with no build step. Ideas sync to **Supabase**, or fall back to **localStorage** when no keys are configured. Every push to `main` deploys to **GitHub Pages**.

```
index.html               App shell
css/styles.css           Styles (dark/light themes, responsive)
js/app.js                App logic (stores, scoring, UI)
js/theme-boot.js         Applies saved theme before first paint
js/config.example.js     Template for js/config.js (git-ignored)
supabase/schema.sql      Table + RLS policies
.github/workflows/ci-cd.yml
```

## 1. Priority Score

```
score = urgency weight + coolness × 6 + effort bonus
```

| Urgency | Weight | | Effort | Bonus |
|---|---|---|---|---|
| Do now | 50 | | Quick win (< 1 hr) | +20 |
| Weekend | 30 | | Medium (few hrs) | +10 |
| Someday | 15 | | Big project | +0 |

Coolness is 1–5 flowers (6–30 points), so scores run on a 0–100 scale: from **21** (someday, 1 flower, big project) up to **100** (do now, 5 flowers, quick win). Urgency is worth up to 50 points, coolness up to 30 and effort up to 20.
Example: *Weekend + 4 flowers + Quick win* = 30 + 24 + 20 = **74**. Done ideas always sink to the bottom.

## 2. Supabase setup (free)

1. Create a project at [supabase.com](https://supabase.com) → **New project**.
2. Open **SQL Editor → New query**, paste the contents of `supabase/schema.sql`, and click **Run**.
3. Copy your **Project URL** and **anon public key** from **Project Settings → API**.

> ⚠️ The starter RLS policies let anyone with your anon key read and write ideas. That's fine for a personal URL. Before you share the app publicly, add Supabase Auth and switch to the owner-only policies described in `schema.sql`.

**Run locally:**

```bash
cp js/config.example.js js/config.js   # then paste your URL + anon key
npx serve .                             # or: python -m http.server 8000
```

With no `js/config.js` (or empty values), the app runs in **Local Mode** and starts with 4 sample ideas.

## 3. GitHub configuration

1. **Settings → Secrets and variables → Actions → New repository secret**. Create **two separate secrets**: the *Name* is the variable name, and the *Secret* is your real value (no quotes).

   | Name | Secret (value) |
   |---|---|
   | `SUPABASE_URL` | Your project URL, e.g. `https://abcdefghijkl.supabase.co` |
   | `SUPABASE_ANON_KEY` | Your **anon public** key (`eyJ...`) from Project Settings → API |

   Never use the `service_role` key here: it bypasses RLS and would be exposed in the website.
2. **Settings → Pages → Build and deployment → Source: GitHub Actions**.

At deploy time, the workflow writes `js/config.js` from these secrets. The values are passed through environment variables and never printed. If the secrets are missing, the site still deploys and runs in Local Mode, and the workflow shows a warning.

## 4. Test the CI/CD pipeline in 3 steps

1. **Branch and edit:** `git checkout -b bump-version`. Change `APP_VERSION` in `js/app.js` and the footer text in `index.html` (for example, to `v2.0.1`). Commit and push.
2. **Open a PR to `main`:** the **Validate** job runs (file checks, `node --check`, html-validate). The **Deploy** job is skipped on PRs.
3. **Merge the PR:** the push to `main` runs **Validate → Deploy**. In the Deploy logs you'll see `js/config.js generated (values hidden)`. Then open the Pages URL and look for the green **Cloud Synced** badge and the new version in the footer.

You can also redeploy at any time from **Actions → IdeaVault CI/CD → Run workflow**.

## Keyboard shortcuts

`/` focuses search · `n` focuses the new-idea title.
