# Project-management views

| Field   | Value                                                                                                     |
| ------- | --------------------------------------------------------------------------------------------------------- |
| Status  | Proposed                                                                                                  |
| Scope   | Layout, navigation, breadcrumbs, URLs and the intent behind each control of the project-management views |
| Related | [Product behaviour](pm-layer-product.md), [Technical spec](pm-layer-spec.md), [README: Dashboard](../README.md#dashboard) |

## Summary

The Work board is the main view of the dashboard's project-management layer. It shows one swim lane per project. Each lane holds cards for the epics, stories or tasks in that project, sorted by state. A card names its owner and shows a badge when the item stalls or waits on a question. Opening a card shows the item with its timeline, its references, its bound sessions and its transitions. Two more views sit beside the board. The question inbox holds the reader's threads. The decision queue holds the entries that wait on the Driver. Each control's intent is listed in the appendix.

The views are pages of recall's existing dashboard, behind the same Access sign-in, and they read and write through the same API the MCP tools call. The dashboard already has a Board tab, for [the session message board](../README.md#the-board), which this layer leaves alone. So the project board is called Work everywhere: in the tab, the URL and the operation names.

## Wide first

The tracker is designed for a wide screen first. It fills the page width, gives every element plenty of space and air, and shows information only when it is relevant: a card stays calm, and the rest appears on hover, on focus or when the item is opened. A phone still works, but it does not drive the layout.

A reviewer checks these rules on the screenshots a dashboard pull request attaches:

- V1. At 1440 x 900 and 1920 x 1080 the board fills the page width. No fixed-width column leaves empty margins beside it.
- V2. Lanes and their state columns (Open, Blocked, Done) run sideways, Kanban style. When they are wider than the screen, the board scrolls horizontally inside its own area, and the header, level control and filters stay in place.
- V3. A card shows only its title, owner and state; a stall shows as part of the state. Nothing else sits on the card face.
- V4. Everything else about a card (kind, stall reason and age, parent, the other projects that hold it, the reference rollup, open questions and rollup) appears on hover, on keyboard focus, or when the item is opened. Every card can be reached with Tab and shows the same detail on focus as on hover, and Enter opens it. Nothing can be reached by hover alone.
- V5. On a phone (390 x 844) every view stays usable and no Driver action is lost: Transfer, Open again, Decide, Reply, Assign, Transfer seat and Take away all work there. The detail of V4 opens on tap.
- V6. Every dashboard pull request for this layer attaches screenshots at 1440 x 900 and 1920 x 1080 of the screens and states it affects, one with a card's detail shown on focus, and one phone sanity screenshot at 390 x 844.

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

The views are laid out for a wide screen and fill its width (V1). There, the dashboard's tab row gains Work, Inbox and Decisions after Sessions. Under 640 px the views stay usable (V5): inside these views Work, Inbox and Decisions sit in a bottom tab bar, and the full tab row stays one tap away in the header menu. Inbox counts the To me list. Decisions counts the open queue entries. A chip in the header names the seat holder.

## Work board

![Work board, wide screen](pm-layer/pm-board-desktop.svg)

A level control picks the card kind: epics, stories or tasks. Stalled only and Open questions filter every lane. A lane shows the project's name, dates, rollup and counters, and each counter sets the same filter. Lanes and their Open, Blocked and Done columns run sideways and fill the width, and the board scrolls horizontally when they do not fit (V2). Each card shows only its title, owner and state; its kind, stall reason, parent, other projects, reference rollup, open questions and rollup appear on hover, on focus or when it is opened (V3, V4). On a phone the lanes stack, each lane header sticks while its cards scroll, and Blocked and Done fold into one row. New project sits in the header at both widths.

Changed on the phone: the Tumpel mockup opened the card menu with a long press. Here each card has a menu cell at its top right, which opens the same menu; on a wide screen it appears on hover or focus, and on a phone it is always shown. The phone mockup is redrawn with that cell in the first dashboard pull request.

## Project membership

![Add work and references, wide screen](pm-layer/pm-edit-desktop.svg)

![New project, Add work and references, phone](pm-layer/pm-edit-phone.svg)

![Picking a destination project, wide screen](pm-layer/pm-membership-desktop.svg)

![Add to project and the inherited membership refusal, phone](pm-layer/pm-membership-phone.svg)

The lane menu holds Add work and Archive. Add work searches items for that lane. Add to project on the drill-down fixes the item and asks for the destination among the open projects. A project that already holds the item reads In and names the ancestor. A chip names the ancestor that brings the item in. Its x, and Remove from this project on a card menu, can hit the W3 refusal. That refusal names the ancestor and links to it, and the chip stays.

## Drill-down

![Task, wide screen](pm-layer/pm-drill-desktop.svg)

![Task, phone](pm-layer/pm-drill-phone.svg)

![Story on a desktop](pm-layer/pm-drill-story-desktop.svg)

![Story, phone](pm-layer/pm-drill-story-phone.svg)

![Epic at full width](pm-layer/pm-drill-epic-desktop.svg)

![Epic, phone](pm-layer/pm-drill-epic-phone.svg)

Every level uses one layout. The header shows kind, state, stall badge, title, reference rollup, owner or foreman, project chips and the kind's statement. Transition buttons sit under it. A story lists its tasks and an epic its stories, and a row opens that child. On a phone, story and epic open on that list, and a task opens on its timeline.

Added since the Tumpel mockups: under the owner or foreman row, one row per bound session (B3) names the session as recall lists it (its label, its agent name or its handle), its host and its state, and opens `/dashboard/sessions/<sessionId>`. An owner or foreman that is a session links there too. The mockups do not draw this row.

From a lane, the first breadcrumb is that project, kept in `?project=`, and it lists the others. Opened from Inbox or a link, the trail starts at the top ancestor. Back on a phone climbs one level, then returns to the lane or to Inbox.

The timeline lists notes and transitions, newest first, with kind chips. Each composer opens on the author's default kind and shows it beside Add (N3). Under References, each link sits below its type, with its live state and Remove. Add reference asks for the type, then the target: a search field that finds items and artifacts, and, below it, a kind control (Issue, Pull request, Doc or File) beside a URL field. The phone mockup draws them at both widths with the keyboard open on the URL field, and the desktop mockup draws the same row. The picked row or the URL field sets the target kind and id that the form posts (K27).

The forms with the keyboard open hold as the Tumpel mockup drew them, with two changes, so that mockup is not copied. The Assign and Transfer picker offers the choices the spec's K33a names: for a task or an epic, you and the live sessions; for a story, the live sessions, so a foreman is assigned from the phone. The Ask target picker offers you, the item's owner or foreman, the Driver seat when the question is about an item, and the live sessions. Live sessions are the ones the Sessions tab lists.

## Question inbox

![Question inbox, wide screen](pm-layer/pm-inbox-desktop.svg)

![Inbox list, phone](pm-layer/pm-inbox-list-phone.svg)

![Answering, phone](pm-layer/pm-inbox-phone.svg)

![Sender and outside reader, phone](pm-layer/pm-inbox-waiting-phone.svg)

To me, From me and Answered hold the threads as Q8 assigns them. For the sender or the target, opening a thread row marks the thread read and then shows the thread; for anyone else it only shows the thread (K31). A dot marks an unread thread, and New reply marks an answered thread with an unread reply. Driver seat marks a question to the seat. A thread shows the question, the answer, then replies, oldest first. On a phone the list and each thread are full screens. These are the same threads `recall inbox` and the inbox tools read; a plain inbox message with no target shows in none of the three lists. The composer follows Q6 and G2:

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

| Reader                                   | Driver chip | Transfer seat | Take away      | Decide, Reply as the Driver, Assign |
| ---------------------------------------- | ----------- | ------------- | -------------- | ----------------------------------- |
| Seat holder, you                         | Driver: you | Shown         | Shown          | Shown                               |
| Seat holder, a chat agent (through MCP)  | -           | Its tool      | -              | Its tools                           |
| You, while a chat agent holds the seat   | Holder      | Shown         | Shown          | Read-only                           |

A chat agent and a session reach the queue through the MCP tools only, so the dashboard has no row for them.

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

Every view is a route of the single-page app under `/dashboard`, and the account is the one signed in, so no URL names it. The board sits at `/dashboard/work`, with `?level=` and `?filter=`. An item sits at `/dashboard/work/items/<itemId>`, with `?project=` when opened from a lane; that path is also the item's address in a reference and in a session's spine reference. The inbox list sits at `/dashboard/inbox?box=to-me`, `from-me` or `answered`, and a thread at `/dashboard/inbox/<questionId>`. The queue sits at `/dashboard/decisions`.

## Mockups

| View                         | Wide screen                    | Phone                                                    |
| ---------------------------- | ------------------------------ | -------------------------------------------------------- |
| Work board                   | Changed: its cards carry more than title, owner and state (V3) and its lanes do not run sideways (V2); the first board pull request redraws it | Changed: card menu cell replaces the long press; not copied |
| Project membership and edit  | Holds; reference picker redrawn for item and artifact search plus a URL field | Holds; picker redrawn the same way |
| Drill-down, task story epic  | Holds; bound session row not drawn | Holds; bound session row not drawn                   |
| Forms with the keyboard open | -                              | Changed: Assign and Ask pickers; not copied              |
| Question inbox               | Holds                          | Holds                                                    |
| Decision queue               | Changed: no Deciding, new seat sheet; not copied | Changed; not copied                    |
| Driver routes                | -                              | Changed: no Finish deciding, no Owner; not copied        |
| States                       | Changed: the refactor's states; not copied | Changed; not copied                          |

The phone mockups no longer drive the layout. They stay only as the phone sanity reference for V5, and none of them draws a board card, so none contradicts V1 to V4. The copied mockups carry the Tumpel sample data unchanged apart from the product name; names such as `agent-7` and `foreman-1` read as session names here.

## FAQ

**Why is it called Work and not Board?** Recall's dashboard and CLI already have a board, the one-taker message board for sessions. Two boards would make every link, tool and command ambiguous.

**Why are states the columns and projects the rows?** A row per project keeps each working set together. State columns put stalled and blocked work side by side across projects.

**Why does Stalled only keep the lanes?** The reader keeps the project context and the level while acting on a stall.

## Appendix of controls and operations

Each intent is a row of the product doc's Operations by intent. Controls grouped in one row use the same intent, each with its own inputs and its own call.

| Controls                                                                          | Intent                                                          |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Lanes, lane rollups, lane counters                                                | List projects with rollups and counters                         |
| Cards at a level, Stalled only, Open questions, Add work search, child rows, tree | List items, by kind, text, parent, state, badge, project        |
| Drill-down header, reference rollup, References column, bound sessions, Open item | Get an item with rollup, live references and bound sessions     |
| Membership chips, Projects crumb                                                  | List the projects that hold an item                             |
| Add to project picker                                                             | List projects with rollups and counters                         |
| Add work, Add to project                                                          | Add items to a project                                          |
| Remove from this project, chip x                                                  | Remove an item from a project                                   |
| New project                                                                       | Create a project                                                |
| Archive                                                                           | Archive a project                                               |
| Timeline, kind chips                                                              | List an item's timeline, by kind                                |
| Done, met; Blocked; Drop; Open again                                              | Transition an item                                              |
| Add a note, Add a supervisor note                                                 | Append a note                                                   |
| Reference target search                                                           | Search reference targets                                        |
| Add reference                                                                     | Add a reference                                                 |
| Remove on a reference                                                             | Remove a reference                                              |
| Ask a question, Ask the owner                                                     | Ask a question                                                  |
| Inbox lists, Inbox tab count, Questions tab                                       | List threads, by inbox list, subject or target                  |
| Opening a thread                                                                  | For its sender or target, Mark a thread read, then Get a thread; for anyone else, Get a thread |
| Answer                                                                            | Answer a question                                               |
| Reply                                                                             | Reply in a thread                                               |
| Withdraw                                                                          | Withdraw a question                                             |
| Queue, History last 7 days, Decisions tab count                                   | Get the decision queue                                          |
| Decide                                                                            | Decide                                                          |
| Assign, Transfer                                                                  | Assign or transfer an owner or foreman                          |
| Driver chip                                                                       | Get the Driver seat                                             |
| Transfer seat candidate list                                                      | List Driver seat candidates                                     |
| Transfer seat                                                                     | Transfer the Driver seat                                        |
| Consent page Driver checkbox, Take away                                           | Give or take the Driver grant                                   |
| Try again                                                                         | The read that failed, per the States table                      |

## Appendix of terms

| Term        | Meaning                                                 |
| ----------- | ------------------------------------------------------- |
| Swim lane   | One row of the Work board, holding one project's cards  |
| Driver chip | The header control that names the seat holder           |
| Seat sheet  | The panel the Driver chip opens: holder, candidates, grants |
| Composer    | The text field and buttons under a thread or a timeline |
