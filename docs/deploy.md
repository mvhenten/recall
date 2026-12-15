# Deploy recall to your own Cloudflare account

recall runs as one Cloudflare Worker on your account, with a D1 database, R2 buckets and Cloudflare Access in front of it. There are two ways to deploy it. `npm run setup` deploys from your own machine. `npm run deploy` deploys from CI, run by Cloudflare Workers Builds or by a GitHub Actions workflow you add to your fork.

Pick one path when you create a deployment, and keep it. The two paths track resources differently. `npm run setup` finds and creates the database, the `<name>-transcripts` bucket and the Access applications through the Cloudflare API. `npm run deploy` manages them with OpenTofu, which records each one in its state. A deployment that switches path meets resources its new path never recorded.

Both paths write their own Wrangler config. `wrangler.jsonc` holds a placeholder D1 `database_id`, so a plain `wrangler deploy` fails.

Whether the account can stay on the Workers Free plan is covered in [running-in-the-free-tier.md](running-in-the-free-tier.md).

## One-time account setup

These steps need a browser. You do them once per account, before either path.

1. Add the domain that will hold the recall hostname to the account as a zone.
2. Open Zero Trust in the dashboard and pick a team name. The checkout asks for payment details even on the Zero Trust Free plan. Cloudflare does not charge the Free plan ([Cloudflare One setup](https://developers.cloudflare.com/cloudflare-one/setup/)). Both paths read the Zero Trust organization. They stop when the account has none.
3. Buy the R2 subscription under Storage & databases, R2, Overview. R2 needs it before the first bucket exists ([R2 get started](https://developers.cloudflare.com/r2/get-started/)). recall keeps the transcript archive in R2 on every deployment.
4. Create the API token under My Profile, API Tokens, Create Custom Token, with the permissions below. Limit the zone resources to the zone that holds your hostname.
5. For the CI path, add the One-time PIN login method under Zero Trust, Settings, Authentication. `npm run deploy` stops when the account lacks it. `npm run setup` adds it by itself.

| Scope   | Permission                                                   |
| ------- | ------------------------------------------------------------ |
| Account | Account Settings · Read                                      |
| Account | D1 · Edit                                                    |
| Account | Workers R2 Storage · Edit                                    |
| Account | Workers Scripts · Edit                                       |
| Account | Workers AI · Read                                            |
| Account | Access: Apps and Policies · Edit                             |
| Account | Access: Service Tokens · Edit                                |
| Account | Access: Organizations, Identity Providers, and Groups · Edit |
| Zone    | Zone · Read                                                  |
| Zone    | DNS · Edit                                                   |
| Zone    | Workers Routes · Edit                                        |

## Deploy from your machine

From a checkout, with Node 22 or later:

```bash
npm ci
read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN
npm run setup -- --hostname recall.example.com --user alice --email alice@example.com
recall login --endpoint https://recall.example.com
```

The setup reads the token from the environment and never prints it. It creates the D1 database, the R2 bucket for the transcript archive and three Cloudflare Access applications. The first application bypasses Access on `/v2`, `/mcp`, `/openapi.json`, `/.well-known` and `/oauth`, so clients authenticate with the Worker itself. The second covers the hostname in the browser and admits the listed emails through the One-time PIN login method. The third covers `/oauth/consent`, the sign-in step of the [custom connector](../README.md#custom-connector)'s OAuth flow. The setup then migrates the database, maps each email to its user id, deploys the Worker to the hostname and prints the `recall login` command.

You can run the setup again at any time. It finds what exists and creates the rest. A new `--user` and `--email` add a person, and each person's memories stay apart. `--email` repeats for more addresses. `--account <id>` picks the account when the token sees several. `--dry-run` prints what the setup would do.

`--artifact-hostname <pages.example.com>` turns on [artifacts](../README.md#artifacts), which adds a second bucket and a second hostname. The setup creates no Access application for email shares, so a setup deployment publishes artifacts with sharing turned off.

## Deploy from CI

`npm run deploy` applies `infra/` with OpenTofu, migrates D1, syncs the users from `RECALL_USERS` into D1 and deploys the Worker. It refuses a plan that destroys a resource, apart from the retired Access service tokens, their policies and the retired transcript queues. It stops on a missing variable and names it.

| Variable                   | Value                                              |
| -------------------------- | -------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`     | a token with R2 read on `recall-builder-secrets`   |
| `RECALL_ACCOUNT_ID`        | `0123456789abcdef0123456789abcdef`                 |
| `RECALL_ZONE_ID`           | `fedcba9876543210fedcba9876543210`                 |
| `RECALL_HOSTNAME`          | `recall.example.com`                               |
| `RECALL_USERS`             | `{"alice": {"emails": ["alice@example.com"]}}`     |
| `RECALL_ARTIFACT_HOSTNAME` | `artifact.recall.example.com` (optional)           |

Each email in `RECALL_USERS` signs in as that user id and can approve devices. Adding a person is one more entry. Removing a user signs out all of their devices. `RECALL_ARTIFACT_HOSTNAME` turns on [artifacts](../README.md#artifacts), with sharing, on a second hostname in the same zone. OpenTofu then creates the artifact bucket and that hostname's Access applications, and the Worker serves the hostname as a second custom domain.

### Before the first deploy

OpenTofu keeps its state in the R2 bucket `recall-tfstate`, and it does not create that bucket. Create it once:

```bash
npx wrangler r2 bucket create recall-tfstate
```

The deploy reads three secrets from the private R2 bucket `recall-builder-secrets`. It reads them through the R2 API, with the token in `CLOUDFLARE_API_TOKEN`, on every CI system, GitHub Actions included.

- `CLOUDFLARE_TOFU_TOKEN`: the API token from the one-time setup. OpenTofu and Wrangler run with it.
- `TFSTATE_ACCESS_KEY_ID` and `TFSTATE_SECRET_ACCESS_KEY`: the S3 credentials of an R2 API token that can read and write `recall-tfstate`. One way to get them is to take the token's id as the key id and the SHA-256 of the token's value as the secret ([R2 API tokens](https://developers.cloudflare.com/r2/api/tokens/)).

Create the bucket, then pipe each secret into it, so no value lands in a file or in your shell history:

```bash
npx wrangler r2 bucket create recall-builder-secrets
read -rs value && printf '%s' "$value" | npx wrangler r2 object put recall-builder-secrets/CLOUDFLARE_TOFU_TOKEN --pipe --remote
read -rs value && printf '%s' "$value" | npx wrangler r2 object put recall-builder-secrets/TFSTATE_ACCESS_KEY_ID --pipe --remote
read -rs value && printf '%s' "$value" | npx wrangler r2 object put recall-builder-secrets/TFSTATE_SECRET_ACCESS_KEY --pipe --remote
unset value
```

The OpenTofu backend in `infra/versions.tf` takes no state lock. Run one deploy at a time, from one CI system.

### Workers Builds

Connect the repository to the Worker in Workers Builds, and set the deploy command to `npm run deploy`. Set the variables from the table above as build variables. Workers Builds injects `CLOUDFLARE_API_TOKEN` itself.

The Workers Builds variables API refuses account-owned API tokens. `RECALL_ARTIFACT_HOSTNAME` can therefore also live as an object of that name in `recall-builder-secrets`. The build variable wins when both exist.

### GitHub Actions

The repository ships no deploy workflow. The workflow below goes in your fork and replaces three Workers Builds pieces. A repository secret replaces the token Workers Builds injects. Repository variables replace the build variables. The workflow's `npm run deploy` step replaces the Builds deploy command. The `recall-builder-secrets` bucket stays, and the `CLOUDFLARE_API_TOKEN` secret needs R2 read on it.

Create `.github/workflows/deploy.yml` in your fork:

```yaml
name: deploy

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: deploy
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run deploy
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          RECALL_ACCOUNT_ID: ${{ vars.RECALL_ACCOUNT_ID }}
          RECALL_ZONE_ID: ${{ vars.RECALL_ZONE_ID }}
          RECALL_HOSTNAME: ${{ vars.RECALL_HOSTNAME }}
          RECALL_USERS: ${{ vars.RECALL_USERS }}
          RECALL_ARTIFACT_HOSTNAME: ${{ vars.RECALL_ARTIFACT_HOSTNAME }}
```

The `concurrency` group queues a second run behind the first, so only one deploy runs at a time. Set the secret and the variables, then start the first run:

```bash
gh secret set CLOUDFLARE_API_TOKEN
gh variable set RECALL_ACCOUNT_ID --body 0123456789abcdef0123456789abcdef
gh variable set RECALL_ZONE_ID --body fedcba9876543210fedcba9876543210
gh variable set RECALL_HOSTNAME --body recall.example.com
gh variable set RECALL_USERS --body '{"alice": {"emails": ["alice@example.com"]}}'
gh workflow run deploy.yml
```

## Deployments that predate the queue retirement

A deployment whose last release still ran the transcript queue's consumer needs one command before its next deploy. Cloudflare refuses to destroy a queue that still has a consumer, and `wrangler deploy` does not detach it:

```bash
npx wrangler queues consumer remove recall-transcripts recall
```

The next deploy then destroys the two queues and the storage rule that fed them.
