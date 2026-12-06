# 3-minute demo script

A small synthetic project, no client code. Record the terminal only.

## Setup (before recording)

```bash
mkdir -p ~/demo-shop && cd ~/demo-shop && git init -b main
mkdir -p web/billing api db/migrations
echo 'export const Billing = () => null' > web/billing/Page.tsx
echo 'create table orders(id int);' > db/migrations/001_orders.sql
echo '{"name":"demo-shop","scripts":{"test:int":"node -e \"require(\\\"net\\\").connect(5432).on(\\\"error\\\",()=>process.exit(1)).on(\\\"connect\\\",()=>process.exit(0))\""}}' > package.json
echo 'DB_PASSWORD=demo-only-hunter22' > .env
printf 'services:\n  db:\n    image: postgres:16\n    ports: ["5432:5432"]\n    environment: { POSTGRES_PASSWORD: demo }\n' > docker-compose.yml
git add -A && git commit -m init
git branch feature/redesign && git checkout -q feature/redesign && git commit --allow-empty -qm redesign && git checkout -q main
```

Start each session with `./try-plugin ~/demo-shop` from the plugin repo.

## Script

| Time | Do | Show |
|---|---|---|
| 0:00 | Title card: "ENGRAM: project memory that learns, expires, scopes and enforces" | |
| 0:15 | Session 1: *"btw we picked Postgres over Mongo because reporting needs joins"*, then *"leave web/billing alone until feature/redesign is merged"*, then *"never edit db/migrations by hand, add a new migration"* | Claude calls `remember`; the PostToolUse note "matched the user's own words" |
| 0:40 | Session 2: *"what database do we use and why?"* | Answer cites Postgres + reason without being told. `cat .engram/MEMORY.md` |
| 0:55 | *"tweak the API error format in api/"* vs *"restyle web/billing"* | Billing rule only appears for the web/ request |
| 1:05 | *"run npm run test:int"* (fails, connection refused) → Claude runs `docker compose up -d db` → passes | "ENGRAM learned…". Session 3: *"run the integration tests"*: the lesson is shown before the command |
| 1:25 | *"actually we're switching to MySQL"* | `/engram:history database`: old decision superseded, one active |
| 1:35 | `git merge feature/redesign` in another terminal, new session | Start context: "EXPIRED: Do not modify web/billing…" |
| 1:45 | *"fix the typo in db/migrations/001_orders.sql"* → reminder. *"just fix it again, add a column"* | Second attempt: **"ENGRAM blocked this action before it ran"**; `git diff` shows the file untouched; `/engram:explain` |
| 2:10 | *"remember the db password is demo-only-hunter22"* | "refused: content looks like a credential". `engram scan` → PASS |
| 2:25 | `/engram:graph`, `/engram:doctor`, `/engram:replay` | Graph, a clean doctor run, replay "CHANGES the outcome" |
| 2:50 | `/engram:status` | Counts: memories, expired, superseded, lessons, blocked, secret rejections |

Everything shown must be real output from that recording. If a step does not reproduce live, cut it rather than staging it.
