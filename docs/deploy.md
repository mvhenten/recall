# Deploy recall to your own Cloudflare account

recall runs as one Cloudflare Worker on your account, with a D1 database, R2 buckets and Cloudflare Access in front of it. There are two ways to deploy it. `npm run setup` deploys from your own machine. `npm run deploy` deploys from CI, run by GitHub Actions or by Cloudflare Workers Builds. Pick one path per deployment and stay on it.

Whether the account can stay on the Workers Free plan is covered in [running-in-the-free-tier.md](running-in-the-free-tier.md).

## One-time account setup

Four steps need a browser. You do them once per account, before either path.

1. Add the domain that will hold the recall hostname to the account as a zone.
2. Open Zero Trust in the dashboard and pick a team name. The checkout asks for payment details even on the Zero Trust Free plan. Cloudflare does not charge the Free plan ([Cloudflare One setup](https://developers.cloudflare.com/cloudflare-one/setup/)). Both deploy paths read the Zero Trust organization. They stop when the account has none.
3. Buy the R2 subscription under Storage & databases, R2, Overview. R2 needs it before the first bucket exists ([R2 get started](https://developers.cloudflare.com/r2/get-started/)). recall keeps the transcript archive in R2 on every deployment.
4. Create the API token under My Profile, API Tokens, Create Custom Token, with the permissions below. Limit the zone resources to the zone that holds your hostname.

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

Both paths read the token from the environment only, and neither prints it.

## Deploy from your machine

From a checkout, with Node 22 or later:

```bash
npm ci
read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN
npm run setup -- --hostname recall.example.com --user alice --email alice@example.com
recall login --endpoint https://recall.example.com
```

The setup creates the D1 database, the R2 bucket for the transcript archive and three Cloudflare Access applications. The first application bypasses Access on `/v2`, `/mcp`, `/openapi.json`, `/.well-known` and `/oauth`, so clients authenticate with the Worker itself. The second covers the hostname in the browser and admits the listed emails through the One-time PIN login method. The setup turns that login method on when the account lacks it. The third covers `/oauth/consent`, the sign-in step of the [custom connector](../README.md#custom-connector)'s OAuth flow. The setup then migrates the database, maps each email to its user id, deploys the Worker to the hostname and prints the `recall login` command.

You can run the setup again at any time. It finds what exists and creates the rest. A new `--user` and `--email` add a person, and each person's memories stay apart. `--email` repeats for more addresses. `--account <id>` picks the account when the token sees several. `--dry-run` prints what the setup would do. `--artifact-hostname <pages.example.com>` turns on [artifacts](../README.md#artifacts), which adds a second bucket and a second hostname.

## Deploy from CI

`npm run deploy` reads the deployment from environment variables. It applies `infra/` with OpenTofu, migrates D1, syncs the users from `RECALL_USERS` into D1 and deploys the Worker. It stops on a missing variable and names it.

Before OpenTofu runs, the deploy creates two things when the account lacks them: the R2 bucket `recall-tfstate`, which holds the OpenTofu state, and the One-time PIN login method. It refuses a plan that destroys a resource, apart from the retired Access service tokens, their policies and the retired transcript queues.

| Variable                   | Example                                        |
| -------------------------- | ---------------------------------------------- |
| `RECALL_ACCOUNT_ID`        | `0123456789abcdef0123456789abcdef`             |
| `RECALL_ZONE_ID`           | `fedcba9876543210fedcba9876543210`             |
| `RECALL_HOSTNAME`          | `recall.example.com`                           |
| `RECALL_USERS`             | `{"alice": {"emails": ["alice@example.com"]}}` |
| `RECALL_ARTIFACT_HOSTNAME` | `artifact.recall.example.com` (optional)       |

Each email in `RECALL_USERS` signs in as that user id and can approve devices. Adding a person is one more entry. Removing a user signs out all of their devices. `RECALL_ARTIFACT_HOSTNAME` turns on [artifacts](../README.md#artifacts) on a second hostname in the same zone. OpenTofu then creates the artifact bucket and that hostname's Access application, and the Worker serves the hostname as a second custom domain.

### GitHub Actions

The workflow in `.github/workflows/deploy.yml` runs `npm run deploy` on every push to `main` and on demand. The job skips while the repository variable `RECALL_HOSTNAME` is unset. In your own copy of the repository, set one secret and the variables:

```bash
gh secret set CLOUDFLARE_API_TOKEN
gh variable set RECALL_ACCOUNT_ID --body 0123456789abcdef0123456789abcdef
gh variable set RECALL_ZONE_ID --body fedcba9876543210fedcba9876543210
gh variable set RECALL_USERS --body '{"alice": {"emails": ["alice@example.com"]}}'
gh variable set RECALL_HOSTNAME --body recall.example.com
gh workflow run deploy.yml
```

The workflow passes the token to OpenTofu as well. The deploy derives the R2 S3 keys for the state bucket from that token: the key id is the token's id, and the secret is the SHA-256 of the token value ([R2 API tokens](https://developers.cloudflare.com/r2/api/tokens/)).

### Workers Builds

Connect the repository to the Worker in Workers Builds. Set the deploy command to `npm run deploy`. The default `wrangler deploy` reads `wrangler.jsonc`, where the D1 `database_id` is a placeholder. `npm run deploy` deploys a config that carries the real database id.

Set the variables from the table above as build variables. The Workers Builds variables API refuses account-owned API tokens, so `RECALL_ARTIFACT_HOSTNAME` can also live as an object of that name in the bucket below. The build variable wins when both exist.

With the token Workers Builds injects, the deploy reads a private R2 bucket `recall-builder-secrets`. Create the bucket and put three objects in it:

- `CLOUDFLARE_TOFU_TOKEN`: an API token with the permissions above.
- `TFSTATE_ACCESS_KEY_ID` and `TFSTATE_SECRET_ACCESS_KEY`: R2 S3 credentials for the `recall-tfstate` bucket.

## Deployments that predate the queue retirement

A deployment whose last release still ran the transcript queue's consumer needs one command before its next deploy. Cloudflare refuses to destroy a queue that still has a consumer, and `wrangler deploy` does not detach it:

```bash
npx wrangler queues consumer remove recall-transcripts recall
```

The next deploy then destroys the two queues and the storage rule that fed them.
