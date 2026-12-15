# Dashboard

Opening the hostname in a browser shows the Work board at `/`.

The dashboard is a single-page app in `dashboard/`, built with React, Tailwind and shadcn/ui components on recall's own palette, in light and dark mode. It follows the system setting until the reader picks one from the sidebar. It reads and writes through the dashboard's operations of the [API](api.md#api) under `/api/v2`, with a client generated from the TypeSpec contract (`typespec/generated/paths.ts`, written by `npm run generate`). `npm run build:dashboard` builds it into `dashboard/dist`, and `npm run deploy` and `npm run setup` build it first. The Worker serves the build behind the hostname-wide browser Access application, which also covers `/device`. The files of `dashboard/dist`, bound as the `ASSETS` static assets once built, answer under `/assets/`, and the dashboard API calls under `/api/v2/`. Paths outside the Worker’s API, OAuth, device and asset routes answer the app’s one page once the Worker has checked the sign-in and invitation. The Worker serves the page with the dashboard’s content security policy and writes into it the token the app sends on every API call. A deployment without the build serves the API alone. The Worker runs first on every path, so no built file answers at an address of its own. It refuses an email that is not invited. `npm run setup` and the OpenTofu config under `infra/` narrow the bypass application to the API, MCP and OAuth prefixes before widening the browser application to the hostname.

When the Access sign-in lapses (a call answers 401, a 403 that is not the API's own refusal, or a redirect to the Access login), the app says so in a banner that stays until the reader signs in again, with a button that reloads. Until then it sends no writes and keeps every form and draft as it was, so nothing typed is lost to a reload the reader did not choose. A 403 the API explains is shown as that operation's error. Nothing reads again on a timer: a page reads what it shows when it opens, and a session page follows its own transcript.

The sidebar holds one entry per page and collapses to icons, which the browser remembers. Below it sit the line on now (the live and busy session counts, today's cost and today's sessions), the signed-in email and the theme. The keyboard works the way a chat app does:

| Keys     | Does                                                                              |
| -------- | --------------------------------------------------------------------------------- |
| `⌘K`     | jump to any page, live session, memory, past session or artifact                  |
| `⌘/`     | show the shortcuts                                                                |
| `⌘B`     | collapse or expand the sidebar                                                    |
| `Esc`    | close a panel, a sheet or a menu                                                  |
| `↑`      | in an empty message box, bring back the last message sent from it to send again   |
| `⌘Enter` | send the message being written                                                    |
| `:`      | start an emoji; a few letters of its name offer it, and `:shortcode:` shows as it |

`Ctrl` stands in for `⌘` off a Mac. Shortcodes are Slack's. A message, a transcript, a peek and a memory each show `:tada:` as the emoji it names, and the text stored is the shortcode, so the CLI and the tools read what was typed.

- **Work** (`/`) shows the Work board. An item opens over it at `/items/<item id>`.
- **Sessions** (`/sessions`) shows the live sessions of every host as cards, newest activity first: the name each answers to, its host, whether it is busy or idle, what it is on, `repo@branch`, its age and prompt count. Above them sits one pill per host with its live and busy counts, which opens that host's history, and the oldest idle session.
- **A session** (`/sessions/<session id>`) reads one session, live or long over, with its transcript as the main column and its [peeks](sessions.md#taking-a-peek) on a second tab. Beside it are a box to send it a message while a host still holds it, what it is, and what it cost, with the accounts that paid. The transcript is read from the manifest of its file, a window of whole objects at a time, newest first, scrolling back for older. A session that archived delegated turns offers a tab per file. A session a host still holds is followed forward: the page asks every 10 seconds, slowing to once a minute while nothing arrives, and never in a hidden tab. A reader at the foot is carried along; one who has scrolled back is told how many turns arrived below. A message sent here reads as from the dashboard and the signed-in email.
- **History** (`/history`) reads every session ever synced, grouped by UTC day, and narrows by host and by repo or searches the focus lines, the commit subject and the agent name. It sorts newest first or by agent name.
- **Memory** (`/memory`) lists memories beside the one open, narrows them by type and tag, and searches them with the CLI's hybrid ranking at its 0.55 floor. Reading never counts as a recall. The header counts the memories, the recalled, the never recalled and the new in 30 days.
- **Artifacts** (`/artifacts`) lists the [artifacts](artifacts.md#artifacts) this account published, with type, size, when and by whom, both permissions and the live share count. It filters by type, searches, and sorts by publish time, name or size. Each opens in a tab of its own on the artifact hostname. Where the deployment names no artifact hostname the page says publishing is off.
- **Shares** (`/artifacts/<name>/shares`) creates a link share or an email share for one artifact, extends or revokes each, revokes them all, and removes an invite. A new share's address is shown once, with a copy button, since nothing stores it.
- **Stats** (`/stats`) prices the usage: five tiles against the week before, cost per day and over the month by model, the model mix, the token classes per day, efficiency, and the month split by account, host and repo.
- **Insights** (`/insights`) shows the working set and the memories going stale, cache economics, the weekly rhythm as a heat map, where the hours went, and every month on record: cost by model, the busiest repos and the cache hit rate.
- **Labels** (`/labels`) names hosts and accounts. A name replaces the raw value wherever one is printed; filtering stays on the raw value, and an emptied field puts it back.

The prices are Anthropic's published list, in US dollars per million tokens, with a cache write at 1.25 times input and a cache read at a tenth of it. A model the table does not name has its tokens counted and its cost left out, and the page names that model and the tokens it spent. A total mixing priced and unpriced models is marked `≈`.

How far back each page reads:

| Record                | Kept                                 |
| --------------------- | ------------------------------------ |
| a live session        | 24 hours past its last activity      |
| a session history row | for good                             |
| a raw usage event     | 14 days past the server recording it |
| a daily usage rollup  | for good                             |
