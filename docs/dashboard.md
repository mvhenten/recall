# Dashboard

Opening the hostname in a browser shows the Work board at `/`.

The dashboard is a single-page app in `dashboard/`, built with React and Tailwind on [Fabric](https://fabric.technischepartij.nl/), the owner's design system. It copies Fabric's tokens, its app shell and its right-hand panel, and takes its components from shadcn/ui in the base-nova style and its board from ReUI's Kanban. It has a light and a dark mode that follow the system until the reader picks one from the account menu, which also picks the colour theme (Fabric, Normandy or Santorini). It reads and writes through the dashboard's operations of the [API](api.md#api) under `/api/v2`, with a client generated from the TypeSpec contract (`typespec/generated/paths.ts`, written by `npm run generate`). `npm run build:dashboard` builds it into `dashboard/dist`, and `npm run deploy` and `npm run setup` build it first. The Worker serves the build behind the hostname-wide browser Access application, which also covers `/device`. The files of `dashboard/dist`, bound as the `ASSETS` static assets once built, answer under `/assets/`, and the dashboard API calls under `/api/v2/`. Paths outside the Worker's API, OAuth, device and asset routes answer the app's one page once the Worker has checked the sign-in and invitation. The Worker serves the page with the dashboard's content security policy and writes into it the token the app sends on every API call. A deployment without the build serves the API alone. The Worker runs first on every path, so no built file answers at an address of its own. It refuses an email that is not invited. `npm run setup` and the OpenTofu config under `infra/` narrow the bypass application to the API, MCP and OAuth prefixes before widening the browser application to the hostname.

When the Access sign-in lapses (a call answers 401, a 403 that is not the API's own refusal, or a redirect to the Access login), the app says so in a banner that stays until the reader signs in again, with a button that reloads. Until then it sends no writes and keeps every form and draft as it was, so nothing typed is lost to a reload the reader did not choose. A 403 the API explains is shown as that operation's error.

Every read goes through TanStack Query with no retry and no refetch on focus or reconnect. The board and the other work pages stay current through one SharedWorker per browser: it holds the one `/api/v2/work/events` socket and tells every tab when a `WorkChanged` frame arrives or the socket reconnects, and each tab then reads its work queries again from the server. The worker holds no data and reconnects after a fixed 5 seconds. A hidden tab does not read; it catches up when it is shown again. A browser without SharedWorker gets no live board updates.

The page paints a gradient, and the sidebar, the top bar and the collapsed panel strip paint nothing over it. Only `main` scrolls. A right-hand panel is flush against the right edge with square corners, dims nothing and leaves the page behind it usable: a click on the page does not close it, and a click on another card shows that card in the panel. Close, `Esc` and Back close it.

The top bar holds the one app-wide search, a New project button and the account menu. The search asks work items, memories, past sessions and artifacts at once, groups the hits by type and ends each group with a link to every match on that page. The keyboard works like this:

| Keys           | Does                                                        |
| -------------- | ----------------------------------------------------------- |
| `⌘K` or `/`    | put the cursor in the search                                |
| `?`            | on Decisions and Sessions, list the keys of that page       |
| `J` and `K`    | on Decisions and Sessions, move to the next or previous row |
| `1` to `9`     | on Decisions, answer with that option                       |
| `R`            | on Decisions, reply in your own words                       |
| `Enter` or `O` | on Sessions, open the focused session                       |
| `Esc`          | close the panel                                             |
| `⌘Enter`       | send the message being written                              |

`Ctrl` stands in for `⌘` off a Mac. A message, a transcript, a peek and a memory each show `:tada:` as the emoji it names, and the text stored is the shortcode, so the CLI and the tools read what was typed.

Editing follows Fabric. A section opens read-only with its own Edit button, and a field saves when it loses focus, with no success message. A failed read shows a banner with Try again, and a failed save shows on its field with Retry. A one-way action asks the reader to type a word first: the email of a share (or `link`), `revoke N` for every share, and the name of a project to archive it.

- **Work** (`/`) lists the projects grouped Active, Not active and Archived (folded), with progress, stalled and question counts and a menu per project. **New project** (`/projects/new`) is a two-step wizard: a name, then work to bring in.
- **A project's board** (`/projects/<project id>`) has one row per parent, each a Kanban over the account's columns, with Done folded to a strip. The level control picks Epics (one row, the project), Stories (a row per epic, then No epic) or Tasks (a row per story, with its epic's name before it, then No story). A row's title opens its parent. Stalled only, Open questions and Search cards are the server's filters. A card moves by dragging or by Move to in its menu. Columns edits the shared columns in a panel.
- **An item** (`/projects/<project id>/items/<item id>` or `/items/<item id>`) opens in the right-hand panel: transitions and the why-stuck block, then the statement, the questions (answered by choosing an option), the status and assignee, the projects, the references, the children and the timeline with its note box.
- **Decisions** (`/decisions`) shows the questions waiting for an answer beside the focused one, with the history of the last seven days.
- **Sessions** (`/sessions`) is a table of the live sessions of every host. The list comes in one read, so the filter and the order are the browser's and ride the address.
- **A session** (`/sessions/<session id>`) reads one session, live or long over, with its transcript as the main column and its [peeks](sessions.md#taking-a-peek) on a second tab. Beside it on a wide screen are a box to send it a message while a host still holds it, what it is, and what it cost, with the accounts that paid. The transcript is read from the manifest of its file, a window of whole objects at a time, newest first, scrolling back for older. A session that archived delegated turns offers a link per file. A session a host still holds is followed forward: while the tab is visible the page asks every second how far the file reaches, and reads the new bytes when there are some. A reader at the foot is carried along; one who has scrolled back is told how many turns arrived below.
- **History** (`/history`) is a table of every session ever synced, grouped by UTC day, with a collapsible filter panel for hosts and repos. The server filters, sorts and pages it; it searches the focus lines, the commit subject and the agent name.
- **Memory** (`/memory`) lists memories beside the one open, narrows them by type and tag, and searches them with the CLI's hybrid ranking at its 0.55 floor. Reading never counts as a recall. The header counts the memories, the recalled, the never recalled and the new in 30 days.
- **Artifacts** (`/artifacts`) is a table of the [artifacts](artifacts.md#artifacts) this account published, with a type facet, searching and sorting by publish time, name or size. A row opens the artifact in the right-hand panel at `/artifacts?artifact=<name>`, which creates a link share or an email share, extends or revokes each, revokes them all and removes an invite. A new share's address is shown once, with a copy button, since nothing stores it. Where the deployment names no artifact hostname the page says publishing is off.
- **Stats** (`/stats`) prices the usage: five tiles against the week before, the time charts, the model mix, efficiency, and the month split by account, host and repo. The time charts share one range: drag across any of them to zoom them all, and the range rides the address.
- **Insights** (`/insights`) shows the working set and the memories going stale, cache economics, the weekly rhythm as a heat map, where the hours went, and every month on record: cost by model, the busiest repos and the cache hit rate.
- **Settings** (`/settings/hosts` and `/settings/accounts`) names hosts and accounts. A name replaces the raw value wherever one is printed, and each name saves when its field loses focus. Filtering stays on the raw value, and an emptied field puts it back.

The prices are Anthropic's published list, in US dollars per million tokens, with a cache write at 1.25 times input and a cache read at a tenth of it. A model the table does not name has its tokens counted and its cost left out, and the page names that model and the tokens it spent. A total mixing priced and unpriced models is marked `≈`.

How far back each page reads:

| Record                | Kept                                 |
| --------------------- | ------------------------------------ |
| a live session        | 24 hours past its last activity      |
| a session history row | for good                             |
| a raw usage event     | 14 days past the server recording it |
| a daily usage rollup  | for good                             |
