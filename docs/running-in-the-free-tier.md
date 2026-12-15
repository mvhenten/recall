# Running recall on the Workers Free plan

recall runs on the Workers Free plan at no charge for a small team. Two onboarding steps still need billing details. R2 needs a subscription checkout before the first bucket exists, and Zero Trust asks for payment details even on its Free plan. Every deployment needs R2, because the transcript archive lives there. The one-time steps are in [deploy.md](deploy.md#one-time-account-setup).

Nobody has measured recall on a Free account. The numbers below are Cloudflare's published limits, set against the services recall uses.

## What recall uses

recall is one Worker. It stores each user's data in SQLite-backed Durable Objects (`Tenant` and `Mailbox`), keeps device logins and user mappings in D1, archives transcripts in R2 and embeds text with Workers AI. Cloudflare Access guards the hostname. Workers Builds is in play only when it runs the deploy.

## Free plan limits

| Service | Free plan limit | Source |
| --- | --- | --- |
| Workers | 100,000 requests a day, 10 ms CPU per request, 50 subrequests per request | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) |
| Durable Objects | SQLite-backed objects only. 100,000 requests a day, 13,000 GB-s a day, 5 million rows read and 100,000 rows written a day, 5 GB stored | [pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [limits](https://developers.cloudflare.com/durable-objects/platform/limits/) |
| D1 | 5 million rows read and 100,000 rows written a day, 500 MB per database | [pricing](https://developers.cloudflare.com/d1/platform/pricing/), [limits](https://developers.cloudflare.com/d1/platform/limits/) |
| R2 | 10 GB-month of storage, 1 million Class A and 10 million Class B operations a month, free egress | [R2 pricing](https://developers.cloudflare.com/r2/pricing/) |
| Workers AI | 10,000 neurons a day | [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) |
| Access | 50 users | [Zero Trust plans](https://www.cloudflare.com/plans/zero-trust-services/) |
| Workers Builds | 3,000 build minutes a month, 1 concurrent build | [Builds limits](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/) |

The daily limits reset at 00:00 UTC. Past a D1 daily limit, every D1 query fails until the reset. Past the Workers AI allowance, every embedding call fails until the reset.

recall embeds with `@cf/baai/bge-small-en-v1.5`, which costs 1,841 neurons per million input tokens. The 10,000 daily neurons therefore cover about 5.4 million input tokens a day. recall embeds each saved memory, each search query and the prose of each archived transcript.

Each person who signs in through Access takes a seat, whether they log in to the dashboard or approve a device ([seat management](https://developers.cloudflare.com/cloudflare-one/team-and-resources/users/seat-management/)). A seat stays taken until an admin removes the user. The Free plan stops at 50 seats.

## Not verified

It is not known whether every recall request stays inside 10 ms of CPU. The daily request, row and neuron counts for a small team are also unmeasured.
