# ATS & AI Screener Mechanics

How resume-filtering systems actually work, so the optimization targets the real scoring, not folklore.

## Two generations of screener

**Classic ATS (Taleo, Workday, iCIMS, Greenhouse, Lever):**
- Parse the file into structured fields (contact, experience, education, skills)
- Often literal string/keyword matching against the requisition
- Rank by keyword match count and required-field presence
- Break on: multi-column layouts, tables, text boxes, headers/footers, images, non-standard section names, image-only PDFs

**AI / LLM screeners (increasingly common 2025+):**
- Read the CV semantically, less fooled by exact-string gaps, but
- Score title match and seniority heavily
- Reward quantified outcomes and concrete logos/tools
- Penalize generic AI-generated boilerplate and keyword stuffing
- Cross-check claims for internal consistency (dates, titles, progression)

Optimize for both: literal keyword coverage for the classic parsers, semantic strength and honesty for the AI ones.

## What gets weighted

| Signal | Weight | Why |
|---|---|---|
| Exact job-title match | High | Strongest single AI-screener signal |
| Hard-requirement coverage | High | Auto-reject if must-haves missing |
| Keyword density (in context) | Medium-High | Classic ATS core mechanic |
| Recency of relevant experience | Medium | Recent > old for same keyword |
| Quantified outcomes | Medium | AI screeners reward concrete results |
| Named tools/logos | Medium | Both gens pattern-match these |
| Years of experience parsed | High | Often a hard filter threshold |

## Top silent rejection causes

1. **Multi-column layout** — parser reads left-to-right across columns, scrambles everything
2. **Skills in a graphic/table** — skipped entirely by many parsers
3. **Contact info in the header/footer** — many ATS ignore headers, candidate looks contactless
4. **Creative section names** — classifier can't map "My Journey" to "Experience"
5. **Image-only PDF** — zero extractable text, instant zero score
6. **Title mismatch** — "Account Executive" posting, CV says "Sales Lead", AI screener scores low
7. **Keyword stuffing / white text** — detected and penalized by modern screeners
8. **Missing exact keyword variants** — "K8s" present, posting wants "Kubernetes"

## Keyword tactics that are legitimate

- Use both the acronym and the spelled-out form once: "SaaS (Software-as-a-Service)"
- Echo the posting's exact phrasing for skills genuinely held
- Front-load the summary and most-recent role with the top must-haves
- A short, scannable `Skills` section listing genuine tools by their posting-name

## Tactics that backfire

- Hidden white-on-white keyword blocks
- Stuffing a keyword 8 times — AI screeners flag unnatural density
- Listing tools never actually used — collapses in interview
- A wall of buzzwords with no quantified evidence behind them

## Format checklist (ATS-safe)

- [ ] Single column
- [ ] No tables/text boxes for content
- [ ] Contact info in the body, not header/footer
- [ ] Standard headers: Summary, Experience, Skills, Education, Certifications
- [ ] Reverse-chronological, dates as MMM YYYY
- [ ] Standard font, no icon-fonts for text
- [ ] Text-based file (.docx or text PDF), never image PDF
- [ ] Quantified bullets, strong action verbs
- [ ] No spelling errors in keywords (a misspelled keyword = a missed match)
