# Hireloom — Setup via Claude Code

Automated job-search assistant that runs inside **Claude Code**: it scans job boards, scores
each offer against your CV with a free AI, tailors your CV per offer, and fills applications
while **always stopping before Submit** so you review and send them yourself.

You don't need to know git. Claude Code does the technical steps for you.

---

## 🚀 Start here — paste this as your FIRST message in Claude Code

```
Hey — this is "Hireloom", an automated job-search assistant that runs inside Claude Code.
It scans job boards, scores each offer against my CV with a free AI, tailors my CV per offer,
and fills job applications while ALWAYS stopping before Submit so I review and send them myself.

You're reading this inside Claude Code. I'm NOT a developer and not comfortable with git,
so please act as my guide: do the technical steps for me, explain simply, and ask me for
anything you need (my CV, my target roles, my API keys). Go step by step and wait for me.

Before we start, make sure I have Node.js installed (if not, tell me exactly how). Then:

STEP 1 — Get the project
Run these for me and confirm each worked:
   git clone https://github.com/garenfordemacia/Hireloom.git
   cd Hireloom
   npm install
   npx playwright install chromium

STEP 2 — Learn the project
Read the file CLAUDE.md in the project root first. It has the full onboarding flow. Follow it.

STEP 3 — Set up MY data (stays on my computer, never goes online — these files are gitignored)
Help me create:
   - cv.md               (my CV — I'll paste my CV text or my LinkedIn)
   - config/profile.yml   (my name, email, location, target roles, salary range)
   - portals.yml          (companies + keywords to scan — start from templates/portals.example.yml)
   - .env                 (my API keys)

STEP 4 — Keys I need (all free to begin). Tell me how to get each one, one at a time:
   - GEMINI_API_KEY  → free at https://aistudio.google.com/apikey  (scores offers + tailors my CV)
   - a Telegram bot  → via @BotFather in Telegram, plus my chat id  (daily offer digest + approve/reject)
   Tell me clearly if Gmail, Kimi or a Claude API key are optional and what they add.

STEP 5 — Run it
Start the dashboard (npm start → http://localhost:4747). Then walk me through the main features:
the offers pipeline, evaluating an offer, generating a tailored CV, the CV-validation page, and the
autopilot (it NEVER submits automatically — it fills the form and stops so I review and submit myself).

IMPORTANT — keep all my personal data local. Never commit cv.md, config/profile.yml, portals.yml,
modes/_profile.md, .env, data/*, reports/* or output/* — they are gitignored on purpose.

Start with Step 1 now and confirm when each command succeeds.
```

---

## 🔑 Keys you'll need (all free to start)

| Key | Where | What it does |
|-----|-------|--------------|
| `GEMINI_API_KEY` | https://aistudio.google.com/apikey | Scores offers + tailors your CV (free tier) |
| Telegram bot token + chat id | `@BotFather` in Telegram | Daily digest + approve/reject offers from your phone |
| *(optional)* Gmail OAuth | Google Cloud | Tracks recruiter replies in your inbox |
| *(optional)* Kimi / Claude API | Moonshot / Anthropic | Better auto-apply answers / premium CV review |

---

## 🔄 Staying in sync — so improvements flow BOTH ways

We share **one repo**, so when either of us improves the *system* (the scripts, the dashboard),
the other can pull it. Your **personal data never syncs** (CV, profile, keys, reports are gitignored),
so there are no conflicts and nothing private is shared.

You never type git commands — just ask Claude Code:

- **Get the latest improvements:** *"pull the latest updates from the Hireloom repo"*
- **Share an improvement you made:** *"commit and push my system changes (not my personal data)"*

To push changes back, you need write access to the shared repo — ask Maxime to add your GitHub
username as a collaborator (one click for him). Until then you can still clone, use, and improve
everything locally; you just can't push back yet.
