# Stack Census

**What 1,000 open-source apps are built with, measured from their code.**

The 1,000 most-starred self-hostable apps on GitHub, from n8n and Immich to Home Assistant, each mapped from its source code with [Stackmap](https://github.com/AnshumaanSinghh/Stackmap). Not a survey of what people say they use: every count links to the file and line behind it.

**Explore it:** https://anshumaansinghh.github.io/stack-census/

## Findings (December 2026 edition)

**Read every share as a lower bound.** In a hand check of 30 apps, 92% of findings were right, but the scan found only 49% of the technologies those apps use (see [How it works](#how-it-works)).

- **AI is in 18% of apps, and rarely locked to one vendor.** 182 apps integrate an AI provider. OpenAI leads (15% of all apps), then Anthropic (8.8%) and OpenRouter (6.2%). 64% of the AI-enabled apps support two or more providers, and 25 can run on a local model through Ollama.
- **PostgreSQL is the default database.** It is in 36% of apps, ahead of SQLite (23%) and MySQL (20%). 295 apps support more than one database.
- **Redis is in 27% of apps**, and Valkey, its open-source fork, is already in 3%.
- **21% store files in object storage**, led by Amazon S3 (17%) and MinIO (4.5%).
- **Email still means SMTP.** 27% of apps send through a plain SMTP server; Mailgun (5.7%) leads the email APIs.
- **Stripe is in 11% of apps**, the only payment provider above 3%.
- **Docker is the standard way to ship.** 69% have a Dockerfile, 54% a docker-compose file, 11% Kubernetes manifests.
- **Most apps keep few outside dependencies.** The median app talks to 2 third-party services, and 31% talk to none. Integration platforms (PostHog, Activepieces, n8n) talk to 70 or more.
- **TypeScript (19%) narrowly leads PHP (17%)** as the primary language, and React is used in 29% of apps.

Every app has its own page with an architecture map and the evidence for each technology, and every technology has a page listing the apps that use it.

## Look at it yourself

The scans are in this repository, so you can rebuild every count and the whole site in a minute. You need Node 22 or later, and nothing to install:

```bash
git clone https://github.com/AnshumaanSinghh/stack-census.git
cd stack-census
npm run build      # recounts data/scans/ and writes the site to dist/
npm test
```

Then open `dist/index.html` in a browser. To work with the numbers directly, open [`data/apps.csv`](data/apps.csv) or [`data/technologies.csv`](data/technologies.csv) in a spreadsheet.

## How it works

1. **The apps.** Every app in [awesome-selfhosted](https://github.com/awesome-selfhosted/awesome-selfhosted-data) whose source is a GitHub repository, not archived or a fork, updated in the last 12 months. The 1,000 with the most stars are in the census, each pinned to a commit.
2. **The map.** Each repository is downloaded at that commit (no history, media or binaries) and mapped by [Stackmap](https://github.com/AnshumaanSinghh/Stackmap): deterministic static analysis of manifests, imports, docker-compose, Kubernetes, Terraform, env templates and ORM config against a catalog of 500+ technologies. No AI model, and nothing from the repositories is run.
3. **The counts.** An app *uses* a technology when its code imports it, its configuration sets it up, or it runs as a service. Dependencies that are declared but never imported are counted separately.
4. **The check.** Three checkers verified 30 random apps by hand, in ten core categories such as databases, AI, email and payments. 92% of the findings were right (114 of 124), but the scan found only 49% of the technologies those apps use (114 of 231). So read the shares as lower bounds: the real numbers are probably higher.

Full definitions and limits: [methodology](https://anshumaansinghh.github.io/stack-census/methodology.html).

## The data

| File | What it is |
|---|---|
| [`data/census.json`](data/census.json) | Every count on the site |
| [`data/apps.csv`](data/apps.csv) | One row per app: technologies, frameworks, how it ships |
| [`data/technologies.csv`](data/technologies.csv) | One row per technology: how many apps use it |
| [`data/scans/`](data/scans) | The map of each app, with evidence lines |
| [`data/maps/`](data/maps) | Each app's architecture diagram (SVG) |
| [`data/sample.json`](data/sample.json) | The apps, their stars and the commits that were scanned |
| [`data/accuracy.json`](data/accuracy.json) | The hand check |
| [`data/submodules.json`](data/submodules.json) | Apps whose git submodules were not scanned |

Code is MIT. Data is CC BY-SA 4.0; the app list comes from awesome-selfhosted (CC BY-SA 3.0).

## Run a new census

This starts over with today's stars and commits, and **replaces the published sample and scans** in `data/`. To check the published numbers, use [Look at it yourself](#look-at-it-yourself) instead.

```bash
npm install --no-save stackmap-cli@1.0.1

npm run select     # rebuild the sample from awesome-selfhosted (needs a GitHub token: GITHUB_TOKEN or gh auth)
npm run scan       # download and map every app; resumable, about 30 GB of downloads
npm run build      # data/census.json and the site in dist/
```

Found something wrong about an app? [Open an issue](https://github.com/AnshumaanSinghh/stack-census/issues) with the app and what the code really uses. Missed technologies are usually a one-line addition to Stackmap's catalog.

Made by [Anshumaan Singh](https://github.com/AnshumaanSinghh).
