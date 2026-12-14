# CellPlan pipeline setup

What you must configure by hand before `.github/workflows/plan.yml` can run. Nothing here is committed as a
value; every credential lives in GitHub or Vercel settings.

## 1. GitHub secrets and variables

Repo -> **Settings -> Secrets and variables -> Actions**
([GitHub docs](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)).

| Kind | Name | Required | Where it comes from |
|---|---|---|---|
| Secret | `FACTORY_API_KEY` | **yes** | Factory app -> Settings -> API keys, https://app.factory.ai/settings/api-keys ([Droid Exec docs](https://docs.factory.com/droid-exec/overview.md)). The plan job fails in its first step with a clear error if it is missing. |
| Secret | `BOARD_TOKEN` | for Board tracking | A Vercel Board token for CI ([Board CLI reference](https://vercel.com/docs/board/cli-reference)). Without it, events are only written to `out/board-log.jsonl`. |
| Variable | `CELLPLAN_BOARD_CHANNEL` | for Board tracking | The Board channel that receives one thread per planning request, e.g. `cellplan`. |
| Variable | `CELLPLAN_BOARD_NAME` | optional | Board name if the team has more than one (`vercel board list`). |
| Variable | `CELLPLAN_DROID_MODEL` | optional | Droid model ID; default is the CLI default. |

We deliberately use `BOARD_TOKEN` rather than GitHub OIDC so the workflow does not need `id-token: write`.

## 2. GitHub repository settings

Repo -> **Settings -> Actions -> General -> Workflow permissions**
([GitHub docs](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository#configuring-the-default-github_token-permissions)):

- Select **Read and write permissions** (the workflow still narrows each job with its own `permissions:`).
- Tick **Allow GitHub Actions to create and approve pull requests** (needed for `gh pr create --draft`).

Permissions actually requested: `detect` contents:read; `plan` contents:write + pull-requests:write;
`review` contents:read + pull-requests:write. Top level is `permissions: {}`.

## 3. Vercel Preview (viewer)

Option A - Git integration (recommended, no secrets in GitHub):

1. Vercel dashboard -> **Add New -> Project** -> import `sleigh-cell-factory`.
2. Set **Root Directory** to `viewer` ([monorepos](https://vercel.com/docs/monorepos),
   [configure a build](https://vercel.com/docs/builds/configure-a-build#root-directory)). Keep "Include files
   outside the root directory" enabled: the build reads `../out`, `../fixtures` and `../solver`.
3. `viewer/vercel.json` sets install `npm ci`, build `npm run build` (which syncs data first) and output `out`.
4. Every `plan/*` PR then gets a preview that shows that branch's `out/` bundle (the sync script prefers
   `../out` when it holds `results.json`).

Option B - deploy from CI ([external pipelines](https://vercel.com/docs/git/external-pipelines)): add secrets
`VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` (IDs from `.vercel/project.json` after `vercel link`) and
run `vercel pull --yes --environment=preview && vercel build && vercel deploy --prebuilt`. Not wired into the
workflow yet; say if you want it.

## 4. Vercel Board

Board is Experimental on all plans ([concepts](https://vercel.com/docs/board/concepts/boards)) and has **no
public REST API**; `pipeline/board.mjs` uses the `vercel board post` CLI (flags checked against Vercel CLI
68.10.0). Setup:

1. Enable Board for your team in the Vercel dashboard and create (or pick) a board.
2. Create the channel named in `CELLPLAN_BOARD_CHANNEL` (a first post also creates it).
3. Create a CI token and store it as `BOARD_TOKEN`; check it locally with `BOARD_TOKEN=... vercel board whoami`.

Each run posts an intake thread, then replies for claim, each attempt and the checked result, with an
idempotency key per stage. The parsing of the message ID from `--json` output is unverified against a live
board (no token here); if replies land as new threads, check `out/board-log.jsonl` for the returned JSON.

## 5. Docs used

- Droid Exec: https://docs.factory.com/droid-exec/overview.md, https://docs.factory.com/droid-exec/ci-and-locked-down-environments.md, and `node_modules/.bin/droid exec --help` (`-f`, `-o json` -> `.result`, read-only by default).
- Vercel Board: https://vercel.com/docs/board/cli-reference, https://vercel.com/docs/board/sdk, https://vercel.com/changelog/vercel-board-now-supports-mcp-events
- Vercel builds: https://vercel.com/docs/monorepos, https://vercel.com/docs/git/external-pipelines
