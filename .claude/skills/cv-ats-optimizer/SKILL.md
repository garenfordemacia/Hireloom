---
name: cv-ats-optimizer
description: Optimize a CV/resume to score high against ATS (Applicant Tracking Systems) and AI resume-screening agents for a specific job posting. Use whenever the user pastes a CV plus a job description (or just one and asks to tailor it), mentions "ATS", "resume screener", "keyword match", "tailor my CV", "why am I getting rejected", "pass the bots", or wants a resume scored/rewritten against a target role. Calibrated for AE/SE and Data/AI platform roles (Databricks, Snowflake, Samsara, Cloudflare, etc.) but works for any role. Runs a 5-step pipeline (parse posting, gap analysis, keyword integration, ATS-format validation, AI-tell humanizer pass) and outputs a match score plus a rewritten ATS-safe CV. Chains into mantu-humanizer as the final pass. Make sure to use this skill any time both a resume and a target posting are in play, even if the user only says "make this better for the job."
---

# CV ATS Optimizer

## Overview

Most CVs never reach a human. An ATS parses the file, extracts keywords, scores the candidate against the requisition, and ranks. AI screening agents now go further: they read for seniority, title match, and semantic relevance, and they flag AI-generated boilerplate. A strong candidate with a poorly-tailored or badly-formatted CV loses to a weaker one who matched the machine.

This skill closes that gap. It reverse-engineers what the screener is scoring on, rewrites the CV to match it honestly, and validates the format so nothing breaks on parse.

**Core principle:** the CV has two readers, the machine first and the human second. Win the machine without writing for the machine, the human still has to want to call you.

**Hard rule — never fabricate.** Keyword integration means surfacing real experience using the posting's vocabulary, never inventing skills, titles, or dates. A CV that passes the ATS and collapses in the interview is a loss, not a win.

## When to Use

- User pastes a CV and a job posting and asks to tailor, score, or optimize
- User asks why a CV keeps getting auto-rejected
- User mentions ATS, resume bots, keyword matching, or AI screeners
- User is preparing an application for a specific named role
- User has a master CV and wants a role-specific version

## Inputs Required

1. **The CV** (paste, file, or a path like `/home/claude/cv_maxime_v4.js`)
2. **The job posting** (full text ideal, link acceptable if fetchable)

If only the CV is provided, ask for the target posting, optimization needs a target. If only the posting is provided, ask for the CV. Do not proceed on one alone.

## The Pipeline

Run all five steps in order. Do not skip the format step, it is where the most rejections actually happen.

### Step 1 — Parse the posting

Extract and list, verbatim where possible:

- **Hard requirements** (must-haves): years of experience, specific tools, certifications, degrees, clearances, languages
- **Hard skills / keywords**: every named technology, methodology, platform, framework, metric (e.g. "MEDDIC", "Salesforce", "ARR", "Snowflake", "consultative selling", "quota attainment")
- **Soft skills**: as the posting phrases them ("stakeholder management", "cross-functional")
- **Exact job title and seniority** (the title match is heavily weighted by AI screeners)
- **Repeated terms**: words appearing 2+ times signal scoring priority

Produce a clean keyword inventory grouped by category. This is the scoring rubric the machine will use.

### Step 2 — Gap analysis

Compare the CV against the inventory:

- **Present & well-stated** — keyword appears, in context, with evidence
- **Present but weak** — experience exists but the posting's term isn't used (e.g. CV says "managed pipeline", posting says "pipeline generation")
- **Missing but defensible** — no exact match, but real adjacent experience can legitimately surface it
- **Genuinely absent** — the candidate does not have it; flag it, do not invent it

Output a **match score (0–100)** with the breakdown: title match, hard-requirement coverage, keyword density, recency of relevant experience. State the 3–5 highest-leverage fixes.

### Step 3 — Keyword integration

Rewrite to close the "weak" and "defensible" gaps:

- Use the posting's **exact phrasing** for skills the candidate genuinely has (ATS keyword match is often literal string matching, "K8s" ≠ "Kubernetes" to a dumb parser, include both)
- Put the **most important keywords in the top third** (summary + most recent role), where both machines and humans weight heaviest
- Quantify everything possible: revenue, %, headcount, deal size, quota %. AI screeners reward concrete outcomes
- Mirror the **exact job title** in the CV summary or a target-title line when honest to do so
- Keep every claim true and interview-defensible

### Step 4 — ATS-format validation

Reformat for clean machine parsing. This is non-negotiable:

- **Single-column layout.** Multi-column CVs scramble on parse, the #1 silent killer
- **No tables, text boxes, headers/footers, or images** for substantive content, parsers skip or garble them
- **Standard section headers**: `Summary`, `Experience`, `Skills`, `Education`, `Certifications`. Creative headers ("Where I've Made Impact") confuse classifiers
- **Standard fonts**, no icons-as-text, no graphics-as-text
- **Reverse-chronological** experience with `Title — Company — Location — Dates (MMM YYYY)`
- **.docx or clean text-based PDF** (not image PDF). When the user wants a file, use the `docx` skill to produce an ATS-safe `.docx`
- **No keyword stuffing / white-text tricks.** Modern AI screeners detect and penalize this

### Step 5 — Humanizer pass (mandatory)

AI screeners increasingly flag generated boilerplate. Run the output through `mantu-humanizer` before shipping: strip banned words, em-dashes, hedging, generic openings. A CV that reads like ChatGPT wrote it gets discounted by both the machine and the recruiter.

## Output Structure

ALWAYS return in this order:

```
## ATS Match Report — [Role] @ [Company]
**Match score: NN/100**
- Title match: ...
- Hard requirements: X/Y covered
- Keyword coverage: ...
- Top gaps: ...

## Keyword Inventory
[grouped: must-haves / hard skills / soft skills]

## Highest-leverage fixes (ranked)
1. ...

## Rewritten CV (ATS-safe)
[the tailored CV, or a link to the .docx if a file was requested]

## Honesty flags
[anything the candidate does NOT have that the posting requires — surfaced, never papered over]
```

## Notes for AE/SE Data/AI roles

For the user's target roles (Databricks, Snowflake, and similar), screeners weight: quota attainment %, ARR/revenue closed, deal size, sales methodology (MEDDIC/MEDDPICC/Challenger), technical fluency signals (the platform's own ecosystem terms), and named enterprise logos. Surface these in the top third. Technical differentiators the candidate has built (e.g. live AI tooling) read strongly for SE-leaning AE roles, name them concretely.

See `references/ats-mechanics.md` for how parsers and AI screeners actually score, and common rejection causes.

## Red flags — STOP

- Inventing a skill, tool, or date the candidate doesn't have
- Keyword-stuffing or hidden white text
- Shipping a multi-column or table-based "designer" CV as ATS-ready
- Skipping the humanizer pass
- Producing a generic CV when a specific posting was provided
