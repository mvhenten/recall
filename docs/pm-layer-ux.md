# Project-management views

| Field   | Value                                                                                                    |
| ------- | -------------------------------------------------------------------------------------------------------- |
| Status  | Proposed                                                                                                 |
| Scope   | Layout, navigation, breadcrumbs, URLs and the intent behind each control of the project-management views |
| Related | [Product behaviour](pm-layer-product.md), [Technical spec](pm-layer-spec.md), [Dashboard](dashboard.md)  |

## Summary

The Work board is the main view of the dashboard's project-management layer. It lists the projects, and each project opens its own board, a left-to-right Kanban overview: configurable columns carry the flow, and rows group the project's cards by their parent. A card names its assignee and shows a badge when the item stalls or waits on a question. Opening a card shows the item in a right-hand panel with its timeline, its references, its bound sessions and its transitions. The decision queue sits beside the board and holds the entries that wait on you. Each control's intent is listed in the appendix.

The views are pages of recall's dashboard, behind the same Access sign-in, and they read and write through the same API the MCP tools call. The project board is called Work everywhere: in the sidebar, the URL and the operation names. The look, the app shell and the components come from [Fabric](https://fabric.technischepartij.nl/); its rules for layouts, panels, editing and saving apply to every view.

## Wide first

The tracker is designed for a wide screen first. It fills the page from the left, gives every element plenty of space and air, and shows information only when it is relevant: a card stays calm, and the rest appears on hover, on focus or when the item is opened. A phone still works, but it does not drive the layout.

A reviewer checks these rules on the screenshots a dashboard pull request attaches:

- V1. At 1440 x 900 and 1920 x 1080 the board fills the page width. No fixed-width column leaves empty margins beside it.
- V2. The board's columns (the product doc's F1 to F7) run left to right, Kanban style, and its rows run across them. Each row is the parent of its cards (F1). When the columns are wider than the screen, a row scrolls horizontally inside its own area, and the title bar, level control and filters stay in place. The Done column starts as a folded strip that shows its count. Its button, reachable by keyboard, opens it, and the browser keeps that choice.
- V3. A card's face is calm. It shows the kind tag and any stall or Blocked flag, the title, and the assignee, plus the rollup on a story or epic. The column it sits in is its status. Nothing else sits on the card face.
- V4. Everything else about a card (stall reason and age, the reference rollup and last movement) appears on hover and on keyboard focus, and the rest when the item is opened. Every card can be reached with Tab and shows the same detail on focus as on hover, and Enter opens it. Nothing can be reached by hover alone.
- V5. On a phone (390 x 844) every view stays usable and no action is lost. The sidebar gives way to a floating tab bar with Work, Decisions, Sessions, New and More, and the item panel opens as a full screen.
- V6. Every dashboard pull request for this layer attaches screenshots in light and dark mode at 1440 x 900 and 1920 x 1080 of the screens and states it affects, and one phone screenshot at 390 x 844.

Not Jira. The tracker must not look or feel like Jira, and a reviewer checks these don'ts:

- V7. Don't open an item as a full page. On a wide screen an item opens in the right-hand panel beside the board. A deep link to an item opens the board with that panel open.
- V8. Don't use field-heavy forms. A section of the panel opens read-only and has its own Edit button; a field saves when it loses focus. There is no Edit item page and no modal form.
- V9. Don't show a field where it isn't relevant. A field shows only when it holds a value or applies to the item's kind and state: a reason only on a Blocked or Dropped item. An absent value is offered as one quiet action, such as Add reference.
- V10. Don't lead with the ticket key. The title is the largest text in the panel and on a card; only the kind tag, the state and the flags sit above it. The item id never shows on a card or near the title.
- V11. Don't add admin chrome: no screens to configure workflows, schemes, fields or permissions. The only configuration in the tracker is the Columns panel in the board's title bar (F4).

## Scope

This doc owns layout, navigation, breadcrumbs, URLs and the mapping of each control to an intent. [Product behaviour](pm-layer-product.md) owns every rule and every term. The views link these sections of it:

1. [States and transitions](pm-layer-product.md#states-and-transitions) and [rollup](pm-layer-product.md#rollup).
2. [Stall rule](pm-layer-product.md#stall-rule).
3. [Projects](pm-layer-product.md#projects): membership, inherited membership and the values that follow a shared item.
4. [Parties](pm-layer-product.md#parties), [decisions](pm-layer-product.md#decisions), the [decision queue](pm-layer-product.md#decision-queue) and [grants](pm-layer-product.md#grants).
5. [Binding a session](pm-layer-product.md#binding-a-session).
6. [Questions](pm-layer-product.md#questions): who answers, who replies, and the decision queue.
7. [Notes](pm-layer-product.md#notes) and [references](pm-layer-product.md#references).
8. [Operations by intent](pm-layer-product.md#operations-by-intent).

Every control calls a `/v2` operation through the generated client's `/api/v2` lane, the same operation the CLI and the MCP tools call. The views stay current from the spec's events (K30): one SharedWorker per browser holds the socket and tells every tab to read again.

## Layout

The app shell is Fabric's. A full-height sidebar on the left lists Work, Decisions, Sessions, History, Memory, Artifacts, Stats and Insights, with Settings pinned at the bottom; Decisions shows the count of waiting entries, and the sidebar collapses to icons. The top bar holds the one app-wide search, New project and the account menu. The sidebar, the top bar and the collapsed panel strip paint nothing, so the page's gradient runs behind them in light and dark mode, and only the page below the top bar scrolls. Under 768 px the sidebar gives way to the floating tab bar (V5).

A project's board is a detail page. Its title bar holds the project's name with its state, the breadcrumb back to Work, the level control as the view switch, and Columns, Add work and the project menu on the right. The view header under it holds the card count, Search cards, Stalled only and Open questions.

## Work board

Work opens on the project list, with no cards. It groups the projects under Active, Not active and Archived; Archived starts folded and shows its count. A project row shows the name, a progress bar of the rollup, the stalled and open question counters and the project menu. The menu holds Add work, Mark not active or Mark active, and Archive project, which asks for the project's name. An archived project's menu says that archiving is final.

The name opens the project's board. The board's columns carry the flow: To do, Planned, In progress, Review and Done by default, or the set configured for the account (F2). A level control picks the card kind: epics, stories or tasks. Each row is one Kanban and the parent of the cards in it (F1):

- Epics: one row, the project, holding its epics.
- Stories: one row per epic of the project, then No epic.
- Tasks: one row per story of the project, with the story's epic's name in small text before its title, then No story. A story with no epic shows its title alone.

A row's header shows its parent's title, which opens that parent, its rollup, its stalled count and a hidden count that opens the cards in hidden columns (F6). Every parent gets a row, empty ones included. Stalled only, Open questions and Search cards are filters the server applies to the cards. A card moves by drag, or by Move to in its menu, which the keyboard reaches (F5). Each card shows the face of V3, and the rest appears on hover and on focus (V4). Done starts folded (V2).

### Columns panel

Columns, in the title bar, opens the columns in a right-hand panel. It lists the columns in board order with their class (Open or Done). A name saves when its field loses focus. Each row has Move left and Move right, and a menu with Hide or Show. Add column asks for the name, the class and the position. A refused edit, such as hiding the last visible Done column, shows the rule in words (F4).

## Look

The look is Fabric's. `dashboard/src/styles/tokens.css` is Fabric's token file, copied as it is, and the shell and the right-hand panel are Fabric's source. The tracker's own colour roles are in `dashboard/src/styles/roles.css` and only alias Fabric tokens: item state (Open, Blocked, Met, Dropped, Stalled), item kind (Epic, Story, Task), board column (by position, with Done in the success colour), memory type and artifact type. A role colour marks a tag or a dot; it is never the only signal, and a tag always carries its word. Light, dark and the three colour themes (Fabric, Normandy, Santorini) come from the tokens; the account menu picks them.

The panel is square and flush against the right edge, with Fabric's small dark shadow, and it paints a background because it floats. The base layer does not.

## Project membership

Add work, in the title bar and the project menu, opens a panel that searches items for that project. Add to project in the item panel's Projects section fixes the item and asks for the destination among the active and inactive projects. A project that already holds the item reads In. A line names the ancestor that brings an inherited item in. Its remove button, and Remove from this project on a card menu, can hit the refusal for an item held through an ancestor. That refusal names the ancestor and links to it, and the chip stays.

## Item panel

The drill-down is a right-hand panel, never a full page (V7). Opening an item, from a card, a child row, a breadcrumb, a reference or a link, shows it in the panel beside the board. The panel is a third of the page wide by default, and the reader drags its left edge to resize it or collapses it to a strip. The board stays usable behind it: it scrolls, filters, moves cards and opens other items, and nothing dims it.

- **Link.** Opened from a project's board, the panel's URL is `/projects/<projectId>/items/<itemId>`, with the board's `?level=` and filters kept. The item's own address, `/items/<itemId>`, opens the panel over the project list. A deep link opens the page with that panel open.
- **Closing.** Close (x) at the panel's top right, `Esc` or the browser's Back closes it and returns to the board or the project list under it, with the same query. A click on the board does not close it.
- **Moving between items.** With the panel open, clicking another card, a child row or a breadcrumb shows that item in the same panel. Each item shown pushes one history entry, so Back steps to the item before and then closes the panel.
- **Phone.** Under 768 px the panel opens as a full screen, and the same link opens it.

The header holds the title, then the kind tag, state and flags in one line, then the transition buttons (Meet, Block, Drop, Unblock) and Ask. When the item is stuck, the why-stuck block comes first, with what clears each reason and the steps on you. The sections follow, each read-only with its own Edit (V8): Statement (the title and the kind's statement), Questions (answered by choosing an option), Status (the column and the assignee, with the bound sessions), Projects, References, the children (a story's tasks, an epic's stories) and the Timeline with its note box. A section shows only when it has something to show (V9).

The timeline lists notes and every change, newest first, with kind chips. Each note box opens on the author's default kind and shows it beside Add note (N3). Under References, each link sits below its type, with its live state, and Edit shows Remove and Add reference. Add reference asks for the type, then the target: a search field that finds items and artifacts, and, below it, a kind control (Issue, Pull request, Doc or File) beside a URL field. The picked row or the URL field sets the target kind and id that Add reference sends (K27). The Assign picker offers the choices the spec's K33a names: you and the live sessions on every kind. The Ask target picker offers you, the item's assignee (Item assignee), and the live sessions. Live sessions are the ones the Sessions page lists.

On a project's board, the first parent shown in the panel is that project's own row of ancestors, and each ancestor shows in the same panel.

## Decision queue

The queue lists its entries in the order of D7, oldest first, beside the focused entry. A question entry shows the asker, the item and the linked references with live state, with its options as buttons that carry their keys, and Reply for an answer in the reader's own words. An answer that is refused for different text shows the decided text and its author in place. History, last 7 days lists the recent decisions under the list.

A chat agent and a session reach the queue through the MCP tools only, so the dashboard has no row for them.

## Keys

Single-key shortcuts work on Decisions and Sessions whenever focus is not in a field, and `?` lists them.

| Key                      | Action                                |
| ------------------------ | ------------------------------------- |
| `j`, `k` or `Down`, `Up` | Next, previous row                    |
| `1` to `9`               | On Decisions, answer with that option |
| `r`                      | On Decisions, reply in your own words |
| `Enter` or `o`           | On Sessions, open the focused session |
| `/`                      | Put the cursor in the search          |
| `Cmd`+`k` or `Ctrl`+`k`  | Put the cursor in the search          |
| `Esc`                    | Close the panel                       |

## States

Every view follows Fabric's rules for errors and saving. A failed read shows a banner with Try again, a failed save shows on its field with Retry, and nothing shows a success message. A lapsed sign-in or a page that is out of date shows a banner that stays, with a button that reloads.

| View       | Empty                                 | Try again reads                 |
| ---------- | ------------------------------------- | ------------------------------- |
| Work board | What a project is, and New project    | The page, same level and filter |
| Item panel | No notes yet; the note box works      | The same item                   |
| Decisions  | No decisions waiting, and the history | The queue                       |

Stalled only keeps the level and the rows, oldest stall first. Every card names its last movement.

## URL

Every view is a route of the single-page app, and the account is the one signed in, so no URL names it. The project list sits at `/`. A project's board sits at `/projects/<projectId>`, with `?level=`, `?stalled=1`, `?questions=1` and `?q=`, and an item opened from it at `/projects/<projectId>/items/<itemId>`. An item sits at `/items/<itemId>`, which renders the project list with that item's panel open (Item panel); that path is also the item's address in a reference and in a session's spine reference. The API answers an item's address and a board's address as `url` (K37). The queue sits at `/decisions`. A new project is made at `/projects/new`.

## FAQ

**Why are states the columns and parents the rows?** A row per parent keeps each working set together. State columns put stalled and blocked work side by side across a project.

**Why does Stalled only keep the rows?** The reader keeps the project context and the level while acting on a stall.

**Why does a task sit in No story?** A task's parent is a story or an epic (S1). The Tasks level has a row per story, so a task placed straight under an epic has no row of its own.

## Appendix of controls and operations

Each intent is a row of the product doc's Operations by intent. Controls grouped in one row use the same intent, each with its own inputs and its own call.

| Controls                                                                          | Intent                                                      |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Project list, project rollups, project counters                                   | List projects with rollups and counters                     |
| Mark not active, Mark active                                                      | Mark a project active or inactive                           |
| Board columns, column editor list                                                 | List the board's columns                                    |
| Add column, Rename, Move left, Move right, Hide, Show                             | Add, rename, reorder, hide or show a column                 |
| Drag a card, Move to                                                              | Move a card to a column                                     |
| Cards at a level, Stalled only, Open questions, Add work search, child rows, tree | List items, by kind, text, parent, state, badge, project    |
| Drill-down header, reference rollup, References column, bound sessions, Open item | Get an item with rollup, live references and bound sessions |
| Membership chips, Projects crumb                                                  | List the projects that hold an item                         |
| Add to project picker                                                             | List projects with rollups and counters                     |
| Add work, Add to project                                                          | Add items to a project                                      |
| Remove from this project, chip x                                                  | Remove an item from a project                               |
| New project                                                                       | Create a project                                            |
| Archive                                                                           | Archive a project                                           |
| Timeline, kind chips                                                              | List an item's timeline, by kind                            |
| Done, met; Blocked; Drop; Open again                                              | Transition an item                                          |
| Add a note, Add a supervisor note                                                 | Append a note                                               |
| Reference target search                                                           | Search reference targets                                    |
| Add reference                                                                     | Add a reference                                             |
| Remove on a reference                                                             | Remove a reference                                          |
| Ask a question, Ask the assignee                                                  | Ask a question                                              |
| Withdraw                                                                          | Withdraw a question                                         |
| An option of a question, Answer in your own words                                 | Answer a question, or Decide                                |
| Queue, History last 7 days, Decisions tab count                                   | Get the decision queue                                      |
| Decide                                                                            | Decide                                                      |
| Assign, Transfer                                                                  | Assign or transfer an assignee                              |
| Try again                                                                         | The read that failed, per the States table                  |

## Appendix of terms

| Term     | Meaning                                                                                                                                               |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Row      | One row of a project's board: a parent (the project, an epic or a story) and the cards under it, or the last row of cards with no parent of that kind |
| Note box | The text field and buttons at the head of an item's timeline                                                                                          |
