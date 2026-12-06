# Project-management views

| Field   | Value                                                                                                                     |
| ------- | ------------------------------------------------------------------------------------------------------------------------- |
| Status  | Proposed                                                                                                                  |
| Scope   | Layout, navigation, breadcrumbs, URLs and the intent behind each control of the project-management views                  |
| Related | [Product behaviour](pm-layer-product.md), [Technical spec](pm-layer-spec.md), [README: Dashboard](../README.md#dashboard) |

## Summary

The Work board is the main view of the dashboard's project-management layer. It is a left-to-right Kanban overview: configurable columns carry the flow, and rows group the cards for epics, stories or tasks by project or by epic. A card names its owner and shows a badge when the item stalls or waits on a question. Opening a card shows the item with its timeline, its references, its bound sessions and its transitions. Two more views sit beside the board. The question inbox holds the reader's threads. The decision queue holds the entries that wait on the Driver. Each control's intent is listed in the appendix.

The views are pages of recall's existing dashboard, behind the same Access sign-in, and they read and write through the same API the MCP tools call. The dashboard already has a Board tab, for [the session message board](../README.md#the-board), which this layer leaves alone. So the project board is called Work everywhere: in the tab, the URL and the operation names.

## Wide first

The tracker is designed for a wide screen first. It fills the page width, gives every element plenty of space and air, and shows information only when it is relevant: a card stays calm, and the rest appears on hover, on focus or when the item is opened. A phone still works, but it does not drive the layout. The visual reference is the recall artifact [pm-tracker-mock](https://artifact.recall.kattebak.fyi/a/pm-tracker-mock), version 3. Where it and this doc disagree on layout, this doc follows the mock and says so. Three later decisions are newer than the mock, and this doc keeps them: an item opens in a side panel (the mock draws a page), the Done column starts collapsed (the mock draws it open), and the inbox and queue are triage views (the mock draws a list with a reply form). The inbox and the decision queue are the one exception: they are dense triage views built for speed (see Triage), and the airy rules V1 to V4 do not bind them.

A reviewer checks these rules on the screenshots a dashboard pull request attaches:

- V1. At 1440 x 900 and 1920 x 1080 the board fills the page width. No fixed-width column leaves empty margins beside it.
- V2. The board's columns (the product doc's F1 to F7) run left to right, Kanban style, and its project or epic rows run across them, each row's name sticking at the left edge. When the columns are wider than the screen, the board scrolls horizontally inside its own area, and the header, level control and filters stay in place. The Done column is collapsed by default to a narrow strip that shows its name and count. Its expander, reachable by keyboard, opens it, and the browser keeps that choice.
- V3. A card's face is calm and follows the mock. It shows the kind tag and any stall or Blocked flag, the title, and the owner, plus the rollup on a story or epic. The column it sits in is its status. Nothing else sits on the card face.
- V4. Everything else about a card (stall reason and age, parent, the other projects that hold it, the reference rollup, open questions and last movement) appears on hover, on keyboard focus, or when the item is opened. Every card can be reached with Tab and shows the same detail on focus as on hover, and Enter opens it. Nothing can be reached by hover alone.
- V5. On a phone (390 x 844) every view stays usable and no Driver action is lost: Transfer, Open again, Decide, Reply, Assign, Transfer seat and Take away all work there. The detail of V4 opens on tap.
- V6. Every dashboard pull request for this layer attaches screenshots at 1440 x 900 and 1920 x 1080 of the screens and states it affects, one with a card's detail shown on focus and one with the item panel open over the board, and one phone sanity screenshot at 390 x 844.

Not Jira. The tracker must not look or feel like Jira, and a reviewer checks these don'ts:

- V7. Don't open an item as a full page. On a wide screen an item opens in the side panel over the board, and on a phone in a sheet over it (Item panel). A deep link to an item opens the board with that panel open.
- V8. Don't use field-heavy forms. Every field of an item is edited inline in the panel, one field at a time, in place. There is no Edit item page and no modal form listing an item's fields.
- V9. Don't show a field where it isn't relevant. A field shows only when it holds a value or applies to the item's kind and state: a review date only on an epic, a reason only on a Blocked or Dropped item, and no empty section headers. An absent value is offered as one quiet action, such as Add reference.
- V10. Don't lead with the ticket key. The title is the largest text in the panel and on a card; only the kind tag, the state and the flags sit above it, as in the mock. The item id never shows on a card or near the title; it appears only behind Copy link in the panel's menu.
- V11. Don't add admin chrome: no settings sidebar, no screens to configure workflows, schemes, fields or permissions, and no admin navigation. The only configuration in the tracker is the column editor in the board header (F4).

## Scope

This doc owns layout, navigation, breadcrumbs, URLs and the mapping of each control to an intent. [Product behaviour](pm-layer-product.md) owns every rule and every term. The views link these sections of it:

1. [States and transitions](pm-layer-product.md#states-and-transitions) and [rollup](pm-layer-product.md#rollup).
2. [Stall rule](pm-layer-product.md#stall-rule).
3. [Projects](pm-layer-product.md#projects): membership, inherited membership and the values that follow a shared item.
4. [Parties](pm-layer-product.md#parties), [the Driver seat](pm-layer-product.md#the-driver-seat), the [decision queue](pm-layer-product.md#decision-queue) and [grants](pm-layer-product.md#grants).
5. [Binding a session](pm-layer-product.md#binding-a-session).
6. [Questions](pm-layer-product.md#questions): who answers, who replies, and the inbox lists.
7. [Notes](pm-layer-product.md#notes) and [references](pm-layer-product.md#references).
8. [Operations by intent](pm-layer-product.md#operations-by-intent).

Sign-in, the page frame and the error page follow the dashboard refactor's single-page app, which uses tumpel/dashboard's shadcn/ui component set. Every control calls a `/v2` operation through the generated client, the same operation the CLI and the MCP tools call. A gesture such as a long press still has a visible control instead. The views stay current from the spec's events (K30), with no polling.

## Layout

The views are laid out for a wide screen and fill its width (V1). There, the dashboard's tab row gains Work, Inbox and Decisions after Sessions. Under 640 px the views stay usable (V5): inside these views Work, Inbox and Decisions sit in a bottom tab bar, and the full tab row stays one tap away in the header menu. Inbox counts the To me list. Decisions counts the open queue entries. A chip in the header names the seat holder, and a theme switch beside it offers Light, Dark and System (Theme). As in the mock, single actions (New project, Ask, Assign, Add reference, a Blocked or Drop reason, the column editor and the seat sheet) open as a sheet from the right edge, one action each, never a form listing an item's fields (V8).

## Work board

![Work board, wide screen](pm-layer/pm-board-desktop.svg)

The board is a left-to-right Kanban overview of where things stand. Its columns carry the flow: To do, Planned, In progress, Review and Done by default, or the set the Driver has configured (F2). Its rows group the cards, by project or by epic, chosen by a Group by control (F1). A level control picks the card kind: epics, stories or tasks. Stalled only and Open questions filter every row. A project row shows the project's name, dates, a progress bar of its rollup and its counters, and an epic row shows its title and rollup; each counter sets the same filter, and a hidden count opens the cards in hidden columns (F6). The columns fill the width, and the board scrolls horizontally when they do not fit (V2). A card moves by drag, or by Move to in its menu, which the keyboard reaches (F5). Each card shows the face of V3, and the rest appears on hover, on focus or when it is opened (V4). Done starts collapsed (V2). On a phone the rows stack, each row's header sticks while its cards scroll, and each column shows as a labelled group of cards. New project and Columns, which names how many columns are hidden, sit in the header at both widths.

Changed on the phone: the Tumpel mockup opened the card menu with a long press. Here each card has a menu cell at its top right, which opens the same menu; on a wide screen it appears on hover or focus, and on a phone it is always shown. The phone mockup is redrawn with that cell in the first dashboard pull request.

### Column editor

Columns, in the board header, opens the column editor as a sheet for the Driver, as in the mock; any other reader sees the columns read-only. It lists the columns in board order with their class (Open or Done). Each row has Rename, Hide or Show, and Move left and Move right besides drag. Add column asks for the name, the class and the position. A refused edit, such as hiding the last visible Done column, shows the rule in words (F4).

## Color

Color tells things apart: per state, per row (lane) and per item kind. It is never the only signal. Every role is a token on the shared shadcn/Tailwind theme: #210's palette in `src/tokens.ts`, exposed through the `@theme inline` block of `web/src/styles.css`. Each role is defined there for light and dark; `--chart-1` to `--chart-8` are pastel tokens the first PM pull request adds beside the existing ones, and no component holds a hex value. Each `--pm-*` role is exposed as `--color-pm-*`, so Tailwind makes `bg-pm-lane-1` and `text-pm-state-blocked`.

| Role                                             | Token                                                                                        | Defined as                                                                                        | Always paired with                        |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| State Open                                       | `--pm-state-open`                                                                            | `var(--primary)`                                                                                  | The word Open                             |
| State Blocked                                    | `--pm-state-blocked`                                                                         | `var(--warning)`                                                                                  | The word Blocked                          |
| State Done, Met                                  | `--pm-state-met`                                                                             | `var(--success)`                                                                                  | The word Met                              |
| State Done, Dropped                              | `--pm-state-dropped`                                                                         | `var(--muted-foreground)`                                                                         | The word Dropped                          |
| Stalled                                          | `--pm-state-stalled`                                                                         | `var(--destructive)`                                                                              | The word stalled, and its reason on hover |
| Row (lane) 1 to 8, cycling                       | `--pm-lane-1` to `--pm-lane-8`                                                               | `var(--chart-1)` to `var(--chart-8)`                                                              | The project or epic name                  |
| Kind Epic, Story, Task                           | `--pm-kind-epic`, `--pm-kind-story`, `--pm-kind-task`                                        | `var(--chart-7)`, `var(--chart-1)`, `var(--chart-3)`                                              | The kind's name, on its tag               |
| Column To do, Planned, In progress, Review, Done | `--pm-col-todo`, `--pm-col-planned`, `--pm-col-progress`, `--pm-col-review`, `--pm-col-done` | `var(--muted-foreground)`, `var(--chart-1)`, `var(--chart-4)`, `var(--chart-2)`, `var(--success)` | The column's name in its header           |
| Added column, cycling                            | `--pm-col-extra-1` to `--pm-col-extra-5`                                                     | `var(--chart-3)`, `var(--chart-5)`, `var(--chart-6)`, `var(--chart-7)`, `var(--chart-8)`          | The column's name in its header           |

A role color marks a dot, a stripe, a border, or a tint of at most 12% behind foreground text. It is never the color of body text. Text stays `--foreground` or `--muted-foreground` on `--background` or `--card`, at a contrast of at least 4.5:1, and a color mark keeps at least 3:1 against its surface. On the card face, the kind tag carries the kind color with the kind's name, and a flag carries its state color with its word (V3). As in the mock, each column header is a pill in its column's color, and each cell is a soft tray of the same color.

## Theme

The tracker has a pastel light and a pastel dark theme, as the mock draws them. They are shadcn/Tailwind tokens beside the color roles above, in the theme #210 sets up. The header's switch offers Light, Dark and System. System follows `prefers-color-scheme`; the others set shadcn's `dark` class, so the first PM pull request turns #210's `dark` variant, which follows `prefers-color-scheme` only, into that class. A role color is never used at full strength on a surface. Each surface mixes it in:

| Token            | Light                                                                                                  | Dark     | Use                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------ | -------- | ---------------------------------------------------------------------------------------------------- |
| `--pm-tint`      | 15%                                                                                                    | 24%      | Fill of a pill, tag, column header or chip: `color-mix(in srgb, <role> var(--pm-tint), var(--card))` |
| `--pm-tint-soft` | 6%                                                                                                     | 9%       | Fill of a column tray behind cards                                                                   |
| `--pm-deep`      | 78%                                                                                                    | 70%      | Text on a tinted fill: `color-mix(in srgb, <role> var(--pm-deep), var(--foreground))`                |
| `--pm-radius`    | 18px                                                                                                   | 18px     | Cards, panels, trays                                                                                 |
| `--pm-radius-sm` | 12px                                                                                                   | 12px     | Rows, chips, fields                                                                                  |
| `--pm-wash`      | Three radial washes of `--chart-1`, `--chart-7` and `--chart-3` at 20%, 13% and 8% over `--background` | The same | Page background                                                                                      |

Buttons and segmented controls are fully rounded, and cards carry a soft two-layer shadow instead of a border, as in the mock. Text on a tint stays at least 4.5:1 in both themes (Color). Where a mix falls short, `--pm-deep` rises for that theme; the role never changes.

## Typography

These pages drop recall's current dashboard fonts (system-ui and the icon font) and its heavy bold. The mock sets system-ui as a stand-in; the build adds Inter, which #210 does not ship. Its weights and spacing follow the mock. They use the shared theme's modern sans, lighter weights, and more line and letter spacing. The tokens sit on the same theme:

| Token                      | Value                                                 | Use                                                |
| -------------------------- | ----------------------------------------------------- | -------------------------------------------------- |
| `--font-sans`              | `"Inter Variable"`, as tumpel/dashboard uses          | All text                                           |
| `--font-mono`              | `"JetBrains Mono Variable"`, as tumpel/dashboard uses | Ids and URLs                                       |
| `--font-weight-pm-body`    | 400                                                   | Body text and cards                                |
| `--font-weight-pm-label`   | 500                                                   | Small uppercase labels                             |
| `--font-weight-pm-title`   | 300                                                   | Page and item titles                               |
| `--font-weight-pm-heading` | 400                                                   | Row names, card titles, sheet titles, column names |
| `--leading-pm-body`        | 1.7                                                   | Body text                                          |
| `--leading-pm-title`       | 1.35                                                  | Titles                                             |
| `--tracking-pm-body`       | 0.012em                                               | Body text                                          |
| `--tracking-pm-title`      | 0.005em                                               | Titles                                             |
| `--tracking-pm-label`      | 0.1em                                                 | Small uppercase labels                             |
| `--text-pm-dense`          | 13px                                                  | Inbox and queue rows (Triage)                      |
| `--leading-pm-dense`       | 1.4                                                   | Inbox and queue rows                               |
| `--tracking-pm-dense`      | 0                                                     | Inbox and queue rows                               |

The base size stays the shared 15 px. No text on these pages is heavier than 500: emphasis comes from size, spacing and a color role, never from bold. Tailwind's `--font-weight-*`, `--leading-*` and `--tracking-*` namespaces make the utilities `font-pm-title`, `leading-pm-body` and `tracking-pm-label`.

## Project membership

![Add work and references, wide screen](pm-layer/pm-edit-desktop.svg)

![New project, Add work and references, phone](pm-layer/pm-edit-phone.svg)

![Picking a destination project, wide screen](pm-layer/pm-membership-desktop.svg)

![Add to project and the inherited membership refusal, phone](pm-layer/pm-membership-phone.svg)

The lane menu holds Add work and Archive. Add work searches items for that lane. Add to project on the drill-down fixes the item and asks for the destination among the open projects. A project that already holds the item reads In and names the ancestor. A chip names the ancestor that brings the item in. Its x, and Remove from this project on a card menu, can hit the W3 refusal. That refusal names the ancestor and links to it, and the chip stays.

## Item panel (drill-down)

The drill-down is a side panel, never a full page (V7). Opening an item, from a card, a child row, a breadcrumb, a reference, Open item in the inbox or a link, shows it in a right-hand panel over the board. The panel is 40% of the window wide, between 480 and 720 px. The board stays usable behind it: it scrolls, filters, moves cards and opens other items, and nothing dims it.

- **Link.** The panel's URL is the item's address, `/dashboard/work/items/<itemId>`, with the board's `?level=`, `?filter=` and `?project=` kept. A deep link opens the board with that panel open.
- **Closing.** Close (x) at the panel's top right, `Esc` or the browser's Back closes it and returns to `/dashboard/work` with the same query. `Esc` first cancels an open inline edit; the next `Esc` closes the panel. A click on the board does not close it.
- **Focus.** Opening moves focus to the panel's title. The panel is a labelled region, not a modal, so focus is never trapped: `F6` moves focus between the board and the panel. Closing returns focus to the card that opened the panel, or to the board's heading when that card is no longer shown.
- **Moving between items.** With the panel open, clicking another card, a child row or a breadcrumb shows that item in the same panel. With focus in the panel, `j` and `k` show the next and previous card of the board in its order. Each item shown pushes one history entry, so Back steps to the item before and then closes the panel. An inline edit in progress saves on blur, as any inline edit does, before the panel moves on.
- **Phone.** Under 640 px the panel is a sheet over the board, rising to 90% of the screen height and leaving the top of the board in view. It is never a full-page form: every field still edits inline in the sheet. Swiping it down, Close or Back closes it, and the same link opens the board with the sheet up.

Every level uses one layout, the mock's item layout in a panel. The header has the kind tag, state and flags in one line over the title, the largest text (V10). Under it come the kind's statement with its label, and the Blocked, Dropped or Waiting on line when one applies. A side block of the mock becomes the panel's lower section: Status (the column, a Move; F5), owner or foreman with Transfer and the bound sessions, the review date on an epic, Projects, References and Questions. Each shows only when it has something to show (V9). Transition buttons sit under the header. Every field edits inline where it shows: select the title, statement, owner or review date to edit it, `Enter` or blur saves it, and `Esc` cancels (V8). A story lists its tasks and an epic its stories, and a row shows that child in the panel. In the phone sheet, story and epic open on that list, and a task opens on its timeline.

The drill mockups below were drawn as full pages. They still hold for the panel's content and its order, apart from the title-first header, and the first item panel pull request redraws them as a panel and a sheet over the board.

![Task, content of the panel](pm-layer/pm-drill-desktop.svg)

![Task, content of the phone sheet](pm-layer/pm-drill-phone.svg)

![Story, content of the panel](pm-layer/pm-drill-story-desktop.svg)

![Story, content of the phone sheet](pm-layer/pm-drill-story-phone.svg)

![Epic, content of the panel](pm-layer/pm-drill-epic-desktop.svg)

![Epic, content of the phone sheet](pm-layer/pm-drill-epic-phone.svg)

Added since the Tumpel mockups: under the owner or foreman row, one row per bound session (B3) names the session as recall lists it (its label, its agent name or its handle), its host and its state, and opens `/dashboard/sessions/<sessionId>`. An owner or foreman that is a session links there too. The mockups do not draw this row.

From a lane, the first breadcrumb is that project, kept in `?project=`, and it lists the others. Opened from Inbox or a link, the trail starts at the top ancestor. A breadcrumb shows that ancestor in the same panel, and Back steps through the items shown, then closes the panel.

The timeline lists notes and transitions, newest first, with kind chips. Each composer opens on the author's default kind and shows it beside Add (N3). Under References, each link sits below its type, with its live state and Remove. Add reference asks for the type, then the target: a search field that finds items and artifacts, and, below it, a kind control (Issue, Pull request, Doc or File) beside a URL field. The phone mockup draws them at both widths with the keyboard open on the URL field, and the desktop mockup draws the same row. The picked row or the URL field sets the target kind and id that Add reference sends (K27).

The forms with the keyboard open hold as the Tumpel mockup drew them, with two changes, so that mockup is not copied. The Assign and Transfer picker offers the choices the spec's K33a names: for a task or an epic, you and the live sessions; for a story, the live sessions, so a foreman is assigned from the phone. The Ask target picker offers you, the item's owner or foreman, the Driver seat when the question is about an item, and the live sessions. Live sessions are the ones the Sessions tab lists.

## Question inbox

![Question inbox, wide screen](pm-layer/pm-inbox-desktop.svg)

![Inbox list, phone](pm-layer/pm-inbox-list-phone.svg)

![Answering, phone](pm-layer/pm-inbox-phone.svg)

![Sender and outside reader, phone](pm-layer/pm-inbox-waiting-phone.svg)

The inbox is a triage tool, not an email client: see Triage below. As in the mock, the list (320 to 420 px) sits beside the thread's preview on a wide screen, and the decision queue has the same split. To me, From me, Answered and Archived hold the threads as Q8 and Q10 assign them. For the sender or the target, opening a thread row marks the thread read and then shows the thread; for anyone else it only shows the thread (K31). A dot marks an unread thread, and New reply marks an answered thread with an unread reply. Driver seat marks a question to the seat. A thread shows the question, the answer, then replies, oldest first. On a phone the list and each thread are full screens. These are the same threads `recall inbox` and the inbox tools read; a plain inbox message with no target shows in none of the four lists. The composer follows Q6 and G2:

| Reader                                 | Composer                       |
| -------------------------------------- | ------------------------------ |
| Target of an open question             | Answer, Reply                  |
| Seat holder, open question to the seat | Decide, Reply, as in the queue |
| Sender of an open question             | Waiting line, Reply, Withdraw  |
| Sender or target, after the answer     | Reply                          |
| Anyone else                            | Read-only line, no composer    |

## Decision queue

Changed: the Tumpel queue and Driver mockups are not copied. Decide is one transaction here (D9 to D11), so the Deciding mark, the bound text and Finish deciding are gone, and the seat sheet reads recall's parties instead of tenant Owners. The first dashboard pull request for the queue draws both widths fresh, to the text below.

The queue lists its entries in the order of D7, with the oldest open entry expanded. A question entry shows the asker, the item and the linked references with live state, at both widths, with Decide and Reply. Assign entries carry Assign. A Decide that is refused for different text shows the decided text and its author in place. History, last 7 days lists the recent decisions.

The Driver chip opens the seat sheet. It names the holder and lists the candidates (you, and each Driver grant) with Transfer seat. For you only, each grant carries Take away. A grant is given on the connector's consent page, never from the sheet (G4). Seat controls follow D3 and G2:

| Reader                                  | Driver chip | Transfer seat | Take away | Decide, Reply as the Driver, Assign |
| --------------------------------------- | ----------- | ------------- | --------- | ----------------------------------- |
| Seat holder, you                        | Driver: you | Shown         | Shown     | Shown                               |
| Seat holder, a chat agent (through MCP) | -           | Its tool      | -         | Its tools                           |
| You, while a chat agent holds the seat  | Holder      | Shown         | Shown     | Read-only                           |

A chat agent and a session reach the queue through the MCP tools only, so the dashboard has no row for them.

## Triage

The inbox and the decision queue are triage tools built for speed. They are the one dense exception to the airy, calm style of the board (V1 to V4): rows are tight, type is small, and the decision's context sits inline or in a side preview instead of behind a click. Both directions hold, each on its own pages, with the same Color and Typography tokens.

- **Answer in place.** Each open question to the reader shows its options on the row: the question's options (Q9), or Yes and No when it offers none. One press answers, or decides for a seat question (D9). Reply opens an inline composer on the row.
- **Dismiss, archive and delete.** Dismiss is archive for the reader (Q10). Archive and delete work on the focused row or on a selection of up to 100 (Q12). Delete asks once for confirmation and is offered only on closed threads (Q11). An open question to the reader offers no dismiss: it is answered, decided or withdrawn.
- **Filters and search always visible.** The box tabs (To me, From me, Answered, Archived), the filters (unread, to the Driver seat, about an item: `listThreads`' `unread`, `target` and `about`) and the search field stay above the list at every scroll position.
- **Context.** A row shows sender, subject item, age and the question's first line. The focused row's thread, item state and linked references show in a side preview on a wide screen and expand in place on a phone. The queue shows the same for its entries.
- **Dense type.** Triage rows use `--text-pm-dense` (13 px), `--leading-pm-dense` (1.4) and `--tracking-pm-dense` (0), with the weights of Typography and rows 36 px tall. The phone keeps 44 px rows (V5).

Default keys, active whenever focus is not in a text field, and listed by `?`:

| Key                      | Action                                                 |
| ------------------------ | ------------------------------------------------------ |
| `j`, `k` or `Down`, `Up` | Next, previous row                                     |
| `Enter` or `o`           | Open the focused thread in the preview                 |
| `y`, `n`                 | Answer Yes, No; Decide on a seat question              |
| `1` to `6`               | Pick that option                                       |
| `r`                      | Reply on the row                                       |
| `e`                      | Dismiss (archive); `Shift`+`e` unarchive               |
| `#`                      | Delete, after one confirmation                         |
| `x`                      | Select the row; `Shift`+`j`, `Shift`+`k` extend        |
| `*`                      | Select every row shown                                 |
| `/`                      | Focus search                                           |
| `w`                      | Withdraw, for the sender                               |
| `g` then `i`, `d`, `w`   | Go to Inbox, Decisions, Work                           |
| `Ctrl`+`k` or `Cmd`+`k`  | Command menu: every action above, and filters, by name |
| `Esc`                    | Close the preview, clear the selection                 |

## States

Every view follows the dashboard refactor's loading and error states, and Report an issue links to the deployment's issue tracker. The Tumpel state mockups are not copied; the first dashboard pull request draws the loading, empty, error and stalled states at both widths.

| View         | Empty                                 | Try again reads                  |
| ------------ | ------------------------------------- | -------------------------------- |
| Work board   | What a project is, and New project    | The board, same level and filter |
| Drill-down   | No notes yet; the composer works      | The same item                    |
| Inbox list   | No open questions for you             | The same list                    |
| Inbox thread | Not reachable                         | The same thread                  |
| Decisions    | No decisions waiting, and the history | The queue                        |

Stalled only keeps the level and the lanes, oldest stall first. Every card names its last movement and carries Ask the owner and Add a supervisor note, which open the composers with the item and the target or kind set.

## URL

Every view is a route of the single-page app under `/dashboard`, and the account is the one signed in, so no URL names it. The board sits at `/dashboard/work`, with `?level=` and `?filter=`. An item sits at `/dashboard/work/items/<itemId>`, which renders the board with that item's panel open (Item panel), with `?project=` when opened from a lane; that path is also the item's address in a reference and in a session's spine reference. The inbox list sits at `/dashboard/inbox?box=to-me`, `from-me`, `answered` or `archived`, and a thread at `/dashboard/inbox/<questionId>`. The queue sits at `/dashboard/decisions`.

## Mockups

| View                         | Wide screen                                                                                                                                                                                                       | Phone                                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Work board                   | Superseded by [pm-tracker-mock](https://artifact.recall.kattebak.fyi/a/pm-tracker-mock), except the collapsed Done column (V2)                                                                                    | Changed: card menu cell replaces the long press; not copied                                       |
| Project membership and edit  | Holds; reference picker redrawn for item and artifact search plus a URL field                                                                                                                                     | Holds; picker redrawn the same way                                                                |
| Drill-down, task story epic  | Changed: drawn as a full page; holds for the panel's content and order, apart from the title-first header (V10) and the bound session row; the first item panel pull request redraws it as a panel over the board | Changed: drawn as a full screen; holds for the sheet's content; redrawn as a sheet over the board |
| Forms with the keyboard open | -                                                                                                                                                                                                                 | Changed: Assign and Ask pickers; not copied                                                       |
| Question inbox               | Holds                                                                                                                                                                                                             | Holds                                                                                             |
| Decision queue               | Changed: no Deciding, new seat sheet; not copied                                                                                                                                                                  | Changed; not copied                                                                               |
| Driver routes                | -                                                                                                                                                                                                                 | Changed: no Finish deciding, no Owner; not copied                                                 |
| States                       | Changed: the refactor's states; not copied                                                                                                                                                                        | Changed; not copied                                                                               |
| Visual reference             | [pm-tracker-mock](https://artifact.recall.kattebak.fyi/a/pm-tracker-mock), version 3: board, columns, cards, theme, sheets, inbox and queue split                                                                 | The mock's phone layout                                                                           |

The phone mockups no longer drive the layout. They stay only as the phone sanity reference for V5, and none of them draws a board card, so none contradicts V1 to V4. The copied mockups carry the Tumpel sample data unchanged apart from the product name; names such as `agent-7` and `foreman-1` read as session names here.

## FAQ

**Why is it called Work and not Board?** Recall's dashboard and CLI already have a board, the one-taker message board for sessions. Two boards would make every link, tool and command ambiguous.

**Why are states the columns and projects the rows?** A row per project keeps each working set together. State columns put stalled and blocked work side by side across projects.

**Why does Stalled only keep the lanes?** The reader keeps the project context and the level while acting on a stall.

## Appendix of controls and operations

Each intent is a row of the product doc's Operations by intent. Controls grouped in one row use the same intent, each with its own inputs and its own call.

| Controls                                                                          | Intent                                                                                         |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Lanes, lane rollups, lane counters                                                | List projects with rollups and counters                                                        |
| Board columns, column editor list                                                 | List the board's columns                                                                       |
| Add column, Rename, Move left, Move right, Hide, Show                             | Add, rename, reorder, hide or show a column                                                    |
| Drag a card, Move to                                                              | Move a card to a column                                                                        |
| Cards at a level, Stalled only, Open questions, Add work search, child rows, tree | List items, by kind, text, parent, state, badge, project                                       |
| Drill-down header, reference rollup, References column, bound sessions, Open item | Get an item with rollup, live references and bound sessions                                    |
| Membership chips, Projects crumb                                                  | List the projects that hold an item                                                            |
| Add to project picker                                                             | List projects with rollups and counters                                                        |
| Add work, Add to project                                                          | Add items to a project                                                                         |
| Remove from this project, chip x                                                  | Remove an item from a project                                                                  |
| New project                                                                       | Create a project                                                                               |
| Archive                                                                           | Archive a project                                                                              |
| Timeline, kind chips                                                              | List an item's timeline, by kind                                                               |
| Done, met; Blocked; Drop; Open again                                              | Transition an item                                                                             |
| Add a note, Add a supervisor note                                                 | Append a note                                                                                  |
| Reference target search                                                           | Search reference targets                                                                       |
| Add reference                                                                     | Add a reference                                                                                |
| Remove on a reference                                                             | Remove a reference                                                                             |
| Ask a question, Ask the owner                                                     | Ask a question                                                                                 |
| Inbox lists, Inbox tab count, Questions tab                                       | List threads, by inbox list, subject or target                                                 |
| Opening a thread                                                                  | For its sender or target, Mark a thread read, then Get a thread; for anyone else, Get a thread |
| Answer                                                                            | Answer a question                                                                              |
| Reply                                                                             | Reply in a thread                                                                              |
| Withdraw                                                                          | Withdraw a question                                                                            |
| Dismiss, Archive, Unarchive, bulk Archive                                         | Archive or unarchive threads (dismiss)                                                         |
| Delete, bulk Delete                                                               | Delete threads                                                                                 |
| Yes, No, an option on the row                                                     | Answer a question, or Decide                                                                   |
| Queue, History last 7 days, Decisions tab count                                   | Get the decision queue                                                                         |
| Decide                                                                            | Decide                                                                                         |
| Assign, Transfer                                                                  | Assign or transfer an owner or foreman                                                         |
| Driver chip                                                                       | Get the Driver seat                                                                            |
| Transfer seat candidate list                                                      | List Driver seat candidates                                                                    |
| Transfer seat                                                                     | Transfer the Driver seat                                                                       |
| Consent page Driver checkbox, Take away                                           | Give or take the Driver grant                                                                  |
| Try again                                                                         | The read that failed, per the States table                                                     |

## Appendix of terms

| Term        | Meaning                                                              |
| ----------- | -------------------------------------------------------------------- |
| Row (lane)  | One row of the Work board, holding one project's or one epic's cards |
| Driver chip | The header control that names the seat holder                        |
| Seat sheet  | The panel the Driver chip opens: holder, candidates, grants          |
| Composer    | The text field and buttons under a thread or a timeline              |
