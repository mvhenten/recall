# Project-management layer: product behaviour

| Field   | Value                                                                                                                                                                                  |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status  | Proposed                                                                                                                                                                               |
| Scope   | Product behaviour and vocabulary of the spine, projects, the Driver seat, questions, notes, references and grants, as recall serves them. The API and storage shape belong to the spec |
| Related | [Project-management views](pm-layer-ux.md), [Technical spec](pm-layer-spec.md), [README: Questions and answer webhooks](../README.md#questions-and-answer-webhooks)                    |

## Summary

Recall tracks work in four kinds of item. A task is one owner's work with one definition of done. A story is an outcome that a foreman directs, and it closes when the outcome holds. An epic is a bounded theme with an end condition. A project is a time-scoped working set, such as "my week's work", that groups items and owns none of them. The Work board is a left-to-right Kanban overview: configurable columns carry the flow, and rows group the cards by project or by epic.

One seat, the Driver, owns the portfolio and answers the decision queue. You hold it, or a chat agent you granted it to, and it moves by transfer. Agents ask questions through recall's own question and answer threads, and a waiting question shows as a stall. Every item carries append-only notes with a kind, and typed references to issues, pull requests, docs, artifacts, files and other items. The dashboard and the MCP tools call the same operations of one TypeSpec API.

This doc owns behaviour and vocabulary. [Project-management views](pm-layer-ux.md) owns layout, navigation, URLs and the mapping of each control to an intent listed here.

## Why recall

The tracker sits where the work is visible. Recall already spans hosts, harnesses and providers: it holds the sessions of every host signed in to an account, the question and answer threads, and the artifacts with their comments. A session started on Tumpel and a session started on CDE land in the same account here, so one board sees both. A board inside one provider sees only that provider's work.

So the split is:

- Recall owns the tracker: its contract in `typespec/main.tsp`, its rows in the account's own Durable Object, its operations in the Worker, its dashboard views and its MCP tools.
- A provider (Tumpel, CDE, or a plain shell) starts sessions. At session start it may pass one optional spine reference, and that is its whole part in the tracker ([Binding a session](#binding-a-session)).

## Memory stays out

Memory is recall's core path, and the tracker does not touch it:

- M1: The tracker has its own tables. It shares none with memories, their tags, their embeddings or their full-text index.
- M2: The tracker never calls the memory code: save, search, get, edit, delete, inject, embeddings or ranking. No memory route, tool or hook changes for it.
- M3: No reference type targets a memory, and a brief never includes one. A memory never names an item.
- M4: Searching items by text uses the tracker's own full-text index. Items carry no embeddings.

## Vocabulary

| Term         | Meaning                                                                                                                                                     |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item         | A task, story or epic. A project is a working set and holds items                                                                                           |
| You          | The person the account belongs to: the dashboard signed in through Access, or a host's CLI acting for no session                                            |
| Session      | A recall session record: a harness session on any host, on any provider. Its session id names it                                                            |
| Chat agent   | A connector client: an MCP client that registered with recall's OAuth flow, such as a claude.ai conversation, acting for no session. Its client id names it |
| Owner        | The one party that answers for a task or an epic: you or a session                                                                                          |
| Foreman      | The session that directs a story                                                                                                                            |
| Portfolio    | Every story and epic in the account                                                                                                                         |
| Driver seat  | The one seat per account that owns the portfolio and answers the decision queue                                                                             |
| Driver grant | Your permission, given at one connector sign-in, for the tokens of that sign-in to take the Driver seat                                                     |
| Movement     | A transition, an edit, a note, a reference change, a thread post, or a prompt in a bound session, on an item or its descendants                             |
| Rollup       | Values recall derives on read from an item's descendants or a project's content                                                                             |
| Brief        | An item's compiled prompt (N4)                                                                                                                              |
| Saved view   | A board filter. A theme with no end, such as "clear the backlog", is a saved view and never an epic                                                         |

## Parties

Recall has no tenants, members or roles. An account is one person, with the hosts and connector clients they signed in. The tracker lives in that account and is private to it. Four parties act in it:

| Party       | How recall knows the caller                                                           | Holds the Driver seat    |
| ----------- | ------------------------------------------------------------------------------------- | ------------------------ |
| You         | The dashboard's Access sign-in, or a device token on a call that names no session     | Yes, from the dashboard  |
| Session     | A call that names a session id recall can tie to the calling credential (A1)          | Never                    |
| Chat agent  | A connector OAuth token on a call that names no session it can tie to that credential | Only with a Driver grant |
| Driver seat | Not a caller. A question can target it, and its holder answers                        | -                        |

A1: A call acts as a session only when the session id it names is tied to the calling credential: the credential that first synced the session record, which recall keeps from that first sync on. Any other session id is context only: it is recorded with the write and gives no session's rights, and the call acts as you (device token) or as the chat agent (connector token). Naming a session never adds the Driver.

A2: The Driver boundary is a credential recall verifies, not a label. A Driver action is accepted only from the dashboard sign-in, or from a connector token issued under a sign-in that carries a Driver grant and naming no session. You give that grant on the connector's consent page, behind Access, for that one sign-in; the tokens it issues carry the grant through every refresh, and the tokens of any other sign-in of the same client never do. A sign-in loses eligibility for good, and any grant it holds, the first time recall sees it carry a harness: it syncs a session record or names a session on a write. A Driver call names no session. A device token never acts as the Driver.

## Spine items

### Fields a person sees

Every item shows: kind, title, state, owner or foreman, parent, last movement time, stall badge with reason and age, needs-an-owner or needs-a-director badge, open question count, rollup, references with their live state, the sessions bound to it, and its timeline of notes and transitions. Each kind adds one statement:

| Kind  | Statement          | Example                                                    |
| ----- | ------------------ | ---------------------------------------------------------- |
| Task  | Definition of done | The export answers CSV for one month, and a test reads it. |
| Story | Outcome            | A reader downloads their invoices.                         |
| Epic  | End condition      | Every host shows its version on the board.                 |

An epic also has a review date.

S1: A task's parent is a story or an epic. A story's parent is an epic or nothing. An epic has no parent.

S2: A task and an epic each have at most one owner: you or a session. A story has at most one foreman, a session. Foremen direct stories, and nobody else directs one.

S3: Every item starts Open. Creating an item requires its statement, and an epic also requires a review date in the future. An item created without an owner, or a story created without a foreman, is Open and shows needs an owner or needs a director. It enters the decision queue (D6).

S4: A story whose foreman session has left recall's live sessions (it ended, or saw no activity for 24 hours) shows needs a director and enters the decision queue. It keeps naming that foreman, marked inactive. The badge clears when that session is live again or the Driver assigns another foreman.

### Who creates and transfers

| Kind  | Creates                                                       | Assigns or transfers the owner or foreman                   |
| ----- | ------------------------------------------------------------- | ----------------------------------------------------------- |
| Task  | You, a chat agent; a session under an item it owns or directs | The task's owner, its parent's owner or foreman, the Driver |
| Story | You, a chat agent; a session under an epic it owns            | The Driver                                                  |
| Epic  | You, a chat agent                                             | The epic's owner, the Driver                                |

S5: An item's owner or foreman and the Driver edit its title, statement, parent or review date. The timeline keeps the old value as an edit entry.

### States and transitions

Every item is Open, Blocked or Done. Done carries an outcome: Met or Dropped.

| From    | To            | Carries            |
| ------- | ------------- | ------------------ |
| Open    | Blocked       | A reason, required |
| Blocked | Open          | Nothing            |
| Open    | Done, Met     | Nothing            |
| Open    | Done, Dropped | A reason, required |
| Blocked | Done, Dropped | A reason, required |

S6: The item's owner or foreman and the Driver make every transition. A Blocked item whose statement holds returns to Open before Done, Met.

S7: Done is final. A Done item accepts notes and references. Recall refuses its transitions, edits and transfers. A mistaken Done is fixed by a new item that mentions the old one.

S8: A task hands off independently. Its owner marks it Done, Met when its definition of done holds. That waits on no parent, sibling, review or approval.

S9: A story closes when true: its foreman marks it Done, Met when the outcome holds, whatever state its tasks are in. An epic ends on its end condition: its owner marks it Done, Met when the condition holds. Closing a parent never changes a child. Each unfinished child keeps its state and owner and stays on the board and in the parent's rollup. All tasks reaching Done never closes a story.

S10: Transitions and notes are separate. A note never changes a state, and a transition is never a note. Both show in one timeline, each marked as what it is.

### Rollup

S11: A story's and an epic's rollup is "Met tasks of all tasks" over their descendant tasks. A Dropped task leaves both numbers. A task's rollup is its own state.

S12: A card also shows the count of open questions on the item and its descendants and the count of stalled descendants.

S13: Recall derives every rollup on read. No operation writes one.

## Binding a session

Recall starts no session. A provider does, and it may hand the session one item.

B1: A session may carry one optional spine reference, an item's URI, from its start. Tumpel and CDE set it when they start a session for an item. It is the only tracker field a provider passes, and a session without it works exactly as today.

B2: Recall binds the session record to the item the first time the session record arrives carrying the reference. A reference to an item that does not exist, or to a Done item, binds nothing and refuses nothing: the session runs as an unbound session, and the item's timeline is unchanged.

B3: Binding an Open task or epic with no owner makes the session its owner, and binding an Open story with no foreman makes the session its foreman. Binding an item that already has one lists the session on the item as bound and changes no owner. Each bind is movement and shows in the timeline.

B4: A bound session reads its item's brief at start (N6). A prompt in a bound session counts as movement on its item (T1).

## Stall rule

T1: Only an Open item stalls. The stall window is 60 minutes. An item is stalled when one of these holds, and its badge shows the first that holds:

| Order | Reason                | Holds when                                                                                | Age counts from           | Clears when                           |
| ----- | --------------------- | ----------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------- |
| 1     | Waiting on a question | Its owner or foreman asked a question about the item more than 60 minutes ago, still open | That oldest open question | The question is answered or withdrawn |
| 2     | Past review date      | It is an epic and its review date has passed                                              | The review date           | It is Done or the date moves forward  |
| 3     | No movement           | Nothing moved on it or its descendants for 60 minutes                                     | The last movement         | Anything moves                        |

T2: A recent movement never clears reason 1 or 2. An item that stops matching every row loses the badge.

T3: The board shows a badge within one minute of the moment its rule starts to hold and removes it within one minute of the moment it stops, while the board stays open.

## Projects

W1: You or a chat agent create a project with a name and a date range. The dates label the lane and never change membership or state. Name and dates are fixed at creation.

W2: You or a chat agent add items to an open project and remove them. An added item brings all its descendants, now and later. That set is the project's content.

W3: Adding an item already in the content succeeds and changes nothing. Removing an item that is in the content only through an added ancestor fails, and the refusal names that ancestor.

W4: You or a chat agent archive a project. Archiving removes its lane from the board and leaves every item as it was. An archived project refuses additions and removals. Its content and rollup stay derived on read, so they show later changes to its items and new descendants.

W5: A project's rollup is "Met tasks of all tasks" over its content, with each task counted once.

W6: An item can sit in many projects. These follow the item and read the same in every lane: state, owner or foreman, badges, open questions, notes, references and the item's rollup. These belong to one lane: the lane's rollup, its counters, and the card's list of the other projects that hold the item.

W7: A lane's stalled counter counts the cards at the board's current level that carry a stall badge, so every stalled card counts in its lane. The open question counter counts distinct open questions on any item in the content.

## Board columns

F1: The board is a left-to-right Kanban overview of where things stand. Its rows are grouped by project or by epic, the reader's choice, and its columns carry the flow. A card sits in exactly one column, the same one in every row that shows it (W6).

F2: The account has one column set, shared by every row of the board, so the columns line up across projects and epics. The default set is To do, Planned, In progress, Review and Done. Until the Driver first edits the set, the board shows the defaults.

F3: Each column holds one class of state. An Open column holds Open and Blocked items, and a Done column holds Done, Met and Done, Dropped items. Among the defaults, To do, Planned, In progress and Review hold Open, and Done holds Done. A column's class never changes; the Driver adds a new column instead.

F4: The Driver adds, renames, reorders and hides columns, and shows a hidden one again. Each column edit is a Driver action (G2). Names are unique and 1 to 40 characters long, and a set holds at most 12 columns. Recall refuses to hide the last visible Open column or the last visible Done column, so every state always has a visible column.

F5: An item that was never moved sits in the first visible column of its class: a new item in the first Open column, and a Done item in the first Done column. Moving a card to another column of the same class places it there, and the move is movement (T1). The owner or foreman and the Driver move a card, as for transitions (S6). Moving an Open card into a Done column marks it Done, Met. Done is final, so no card moves from a Done column to an Open one (S7). Blocking or unblocking leaves a card in its column, and the card shows Blocked as its state. A Meet or Drop made any other way places the item in the first visible Done column.

F6: Hiding a column keeps its items placed in it. Each row then shows how many of its cards sit in hidden columns, and that count opens their list. Showing the column again puts them back on the board. A hidden column takes no new card.

F7: Columns change nothing else. States, stalls, rollups and the decision queue read as before.

## The Driver seat

D1: Each account has one Driver seat. You hold it when the account starts, and it is always held: by you, or by one chat agent that holds the Driver grant.

D2: You give a Driver grant on a connector sign-in's consent page and take it away from the seat sheet. A session never holds a grant or the seat (A1).

D3: The holder, or you without the seat, transfers the seat to another holder of the Driver grant or back to you. The transfer takes effect when it commits. From then on recall refuses every Driver action of the previous holder that has not committed, and the refusal names the new holder.

D4: When you take away the holding grant, the seat returns to you in the same write, and the previous holder's next Driver write is refused. A grant whose tokens have lapsed keeps the seat but cannot act with it; you transfer the seat back or take the grant away.

D5: The Driver owns the portfolio: the Driver assigns owners and foremen, may transition and transfer any item, and answers the decision queue. The Driver assigns a foreman and never directs a story.

### Decision queue

D6: The decision queue holds three kinds of entry:

| Entry            | Enters when                             | Leaves when                                 | Answered by      |
| ---------------- | --------------------------------------- | ------------------------------------------- | ---------------- |
| Question         | A question targets the Driver seat      | Its answer and its decision note both exist | Decide           |
| Assign an owner  | A task or epic is Open with no owner    | It has an owner or is Done                  | Assign an owner  |
| Assign a foreman | A story shows needs a director (S3, S4) | Its foreman is active or it is Done         | Assign a foreman |

D7: The queue lists entries oldest first by the time each entered. Entries with the same time keep the order recall received them in. An entry keeps its place until it leaves.

D8: Recall accepts a question to the Driver seat only when its subject is an item.

D9: Decide is one operation on a question entry. It posts the answer to the asker and appends a Decision note with the same text to the subject item. Thread and note live in the same account's store, so Decide writes both in one transaction.

D10: A Decide with the same text as a decision already made returns that decision and writes nothing. A Decide with different text is refused and shows the decided text and its author.

D11: Since both halves commit together, an entry is never half decided: it leaves the queue when Decide commits.

D12: The Driver can reply to a question before deciding. A reply keeps the entry in the queue.

D13: The queue lists the questions decided in the last 7 days below the open entries, newest first, each with its decision.

D14: A reader without the seat sees the queue read-only, with the holder's name.

## Questions

Q1: Questions, answers and replies are recall's inbox threads, extended as [Inbox changes](#inbox-changes) lists: one question, at most one answer, then replies, in one thread. The tracker reads and writes the same threads the inbox tools serve; there is no second store of threads.

Q2: Every message carries an envelope: sender, target, kind (question, answer or reply) and thread id. A sender or target is you, a session, a chat agent or the Driver seat. A question can carry a subject, such as an item. The spec names each party and item by URI.

Q3: Recall sets every sender from the caller as [Parties](#parties) reads it. A chat agent's message names its client, and readers see it as that client acting for you. The answering party is the sender of the answer.

Q4: Delivery rule: a question that carries a session id, its wake address, is delivered, as today, whoever posted it; the wake address is a label that routes the delivery and grants nothing. For it, recall delivers `answer.posted` once for its answer and once for each later reply not posted with that same session id, to the webhooks the account registered for `answer.posted`, signed per [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md) as today. Each delivery carries the question's session and the new message, so the provider that started that session wakes it with no change to its receiver. A question without a session id has nothing to wake, and its thread is read in the inbox. Recall wakes no session itself.

Q5: You, a session or a chat agent asks. Ask the owner on an item targets its owner or foreman at the moment of asking.

Q6: The target answers, and a question takes one answer. A chat agent, acting for you, also answers a question to you. For the Driver seat, the holder answers through Decide. The sender and the target reply. Every other party in the account reads.

Q7: A question stays open until answered or withdrawn. Its sender withdraws it. A withdrawn thread is final and never enters the decision queue. Withdraw and Decide commit in the same store, so whichever commits first wins: a decided question can no longer be withdrawn, and Decide on a withdrawn one is refused.

Q8: Every thread a reader takes part in sits in one inbox list, checked in this order:

1. To me: it is open and targets the reader, or the Driver seat while the reader holds it. Or it holds a reply the reader has not read.
2. From me: the reader sent it and it is open.
3. Answered: every other thread.

Opening a thread marks it read for that reader. An answered thread with an unread reply sits in To me until read, then in Answered.

Q9: A question can offer up to 6 options. Its target answers in text as before, or by picking one, or by Yes or No when it offers none, and the pick is the answer's text, under the one-answer rule of Q6. For the Driver seat, the pick is a Decide (D9).

Q10: Dismiss is archive: there is no third primitive. A reader archives a thread it takes part in, for itself alone. The thread leaves that reader's three lists for Archived and is marked read for that reader. The reader unarchives it again, and a new answer or reply brings it back to every reader who archived it. Archive changes nothing for anyone else and nothing about the thread. Recall refuses to archive an open question that targets the reader, or the Driver seat while the reader holds it, so a question waiting on its reader never drops out of sight; it is answered, decided or withdrawn instead.

Q11: Delete removes a closed thread for everyone: the question, its answer, its replies and every reader's read and archive state. You delete any closed thread, and any other party deletes a closed thread it sent. A thread is closed once answered or withdrawn. Recall refuses to delete an open question, so a deletion never strands a decision queue entry or a session waiting on an answer. A delete delivers nothing, and since nothing can be posted to a deleted thread, it never wakes a session later. A decision made on a deleted thread stays: its Decision note on the item and its row in the decision history.

Q12: Archive and delete take 1 to 100 threads in one call, each named once. Either every one of them succeeds, or nothing changes and recall names each refused thread with its rule.

### Inbox changes

The inbox as the [README](../README.md#questions-and-answer-webhooks) describes it requires a session id on every question, threads a reply by its parent id, treats any reply as the answer, expires a message after 30 days and evicts read messages past 1,000. The tracker needs these changes to it, which are now recall's own design work rather than a dependency on another service:

1. I1: A question carries a target: you, a session, a chat agent or the Driver seat (Q2, Q5, Q6, Q8, D6).
2. I2: A question can come from a sender with no session: you or a chat agent (Q2, Q5).
3. I3: The sender withdraws an open question. The thread reads withdrawn and final, and an answer to it is refused (Q7).
4. I4: A post states whether it answers or replies, and recall marks a question's answer apart from its replies. A question takes one answer and refuses a second. A reply never answers a question (Q6, D9, D12). Recall keeps room for that one answer from the moment it admits the question.
5. I5: Each reply that Q4's delivery rule covers sends its own signed `answer.posted` delivery with its own `webhook-id`.
6. I6: An open question and its thread are neither expired nor evicted until answered or withdrawn (Q7, D6).
7. I7: Read state is kept per reader, since To me and From me depend on who reads (Q8). The account-wide unread state the inbox commands read today keeps working.
8. I8: A thread is archived per reader and deleted for everyone, in bulk, and a question can offer options (Q9 to Q12). The thread lists are filtered and searched by text.

A plain message (`kind` unset) and the existing inbox commands keep their behaviour.

## Notes

N1: A note is an append-only entry on one item with a kind, an author, a time and text. Recall never edits or deletes a note, its kind, its author or its time. A correction is a new note.

N2: The initial kinds:

| Kind       | Meaning                                        |
| ---------- | ---------------------------------------------- |
| Supervisor | Guidance for the item's owner or foreman       |
| Choice     | A choice the owner or foreman made and why     |
| Decision   | A decision that binds the item and its subtree |

N3: Each author may write these kinds on an item, and the composer opens on the default:

| Author                          | May write                                              | Default    |
| ------------------------------- | ------------------------------------------------------ | ---------- |
| The Driver                      | Decision, Supervisor, and Choice when it owns the item | Decision   |
| The item's owner or foreman     | Choice, and Supervisor when it is you                  | Choice     |
| An ancestor's owner or foreman  | Supervisor                                             | Supervisor |
| You, or a chat agent, otherwise | Supervisor                                             | Supervisor |

The author sees the kind and changes it to any kind it may write before adding. Decide writes its Decision note itself.

N4: An item's brief has two parts. First the item: kind, title, statement, state, owner or foreman, references with live state, then its notes oldest first. Then each ancestor, nearest first: kind, title, statement, then its Supervisor and Decision notes oldest first. The brief references ancestor notes, and recall copies no note to a child. A project never enters a brief, and neither does a memory (M3).

N5: A brief over the size the spec sets leaves out the item's Choice notes, oldest first, until it fits, and states how many it left out. Supervisor and Decision notes never leave. A brief that still does not fit is refused, naming its size and the limit.

N6: A bound session (B1) and a foreman read the item's brief through Read a brief. Both get the same text for the same item at the same moment. Starting a session for an item is the provider's act: it starts the session with the item's reference, and the session reads the brief.

N7: A kind that grows its own lifecycle, queries or constraints becomes its own primitive through a design change.

## References

R1: A reference is a typed link from an item to a URI: a GitHub issue, a GitHub pull request, a doc, a recall artifact, a file, or another item. The types form a closed set. Each type accepts some target kinds and rolls up by its own rule:

| Type       | Targets                   | Rollup on the item                                                                                                                                                                                                                             |
| ---------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| implements | Issue, pull request, item | "k of n implemented". n counts every implements reference. k counts an issue closed as completed, a merged pull request, an item Done, Met. With n of n on an Open item, it adds "ready to close". With no implements reference, no line shows |
| blocks     | Issue, pull request, item | "blocks n". n counts references whose target is unfinished while the item is not Done. A target item shows "waiting on" the item for as long as it counts. Recall writes nothing to an external target                                         |
| reviews    | Pull request, artifact    | A pull request's state, the first that holds: merged, closed, draft, changes requested, approved, open; a review counts by each reviewer's latest one. An artifact's open comment count on its current version                                 |
| mentions   | Any                       | No rollup. The link shows its target's state                                                                                                                                                                                                   |

R2: An unfinished target is an open issue, an open or draft pull request, or an item not Done.

R3: Each target shows its live state: an issue as open, completed or not planned; a pull request as draft, open, merged or closed; an item as its state; an artifact as its current version and open comments; a doc or file as File. A target recall cannot read shows Unknown with its last known state and when it was read. Unknown counts as unfinished. Recall reads GitHub without credentials, so a target in a private repository, or one GitHub will not answer for, reads Unknown. A GitHub state always shows when it was read, and a page with many stale targets may show an older read than the item page does.

R4: References never change a state. "Ready to close" and "waiting on" are hints, and the owner or foreman still transitions.

R5: The rollup shows on the card and in the item's header. The item lists each link under its type with its live state.

R6: You, a chat agent and the item's owner or foreman add and remove references. Each change is movement and shows in the timeline.

## Grants

G1: Recall checks every rule in the Worker, inside the transaction that commits the write, and the dashboard and the MCP tools call the same operations of one TypeSpec API, so both clients get the same answer. Every refusal names the rule the caller fails.

G2: Driver actions need the caller to hold the seat when the action commits: Decide, a Decision note, a reply as the Driver, a column edit (F4), an assignment the assign table gives only to the Driver, and a transition or transfer of an item the caller neither owns nor directs. You transfer the seat without holding it (D3).

G3: A session follows the same actor rule as any caller for each operation: the create, assign and transition rules, N3 for notes, R6 for references and Q5 and Q6 for threads. Owning an item gives no rights over a descendant's transitions. Recall refuses a Driver action from a call that names a session, and from any device token (A1, A2).

G4: You give a Driver grant on the connector consent page and take it from the seat sheet, both behind the dashboard's Access sign-in.

## Operations by intent

Each intent is one operation in `typespec/main.tsp`, with one MCP tool and, where the CLI has a use for it, one CLI command. [Project-management views](pm-layer-ux.md) maps each control to these intents. The spec names each operation.

| Intent                                                      | Kind  | Who may call                                |
| ----------------------------------------------------------- | ----- | ------------------------------------------- |
| List projects with rollups and counters                     | Read  | Every party                                 |
| List the projects that hold an item                         | Read  | Every party                                 |
| List items, by kind, text, parent, state, badge, project    | Read  | Every party                                 |
| Get an item with rollup, live references and bound sessions | Read  | Every party                                 |
| List an item's timeline, by kind                            | Read  | Every party                                 |
| Read a brief                                                | Read  | Every party                                 |
| Search reference targets                                    | Read  | Every party                                 |
| List threads, by inbox list, subject or target              | Read  | Every party                                 |
| Get a thread                                                | Read  | Every party                                 |
| Get the decision queue                                      | Read  | Every party                                 |
| Get the Driver seat                                         | Read  | Every party                                 |
| List Driver seat candidates                                 | Read  | The Driver, you                             |
| Create a project                                            | Write | You, a chat agent                           |
| Archive a project                                           | Write | You, a chat agent                           |
| Add items to a project                                      | Write | You, a chat agent                           |
| Remove an item from a project                               | Write | You, a chat agent                           |
| List the board's columns                                    | Read  | Every party                                 |
| Add, rename, reorder, hide or show a column                 | Write | The Driver (F4)                             |
| Move a card to a column                                     | Write | F5                                          |
| Create an item                                              | Write | The create table                            |
| Edit an item                                                | Write | S5                                          |
| Transition an item                                          | Write | S6                                          |
| Assign or transfer an owner or foreman                      | Write | The assign table                            |
| Append a note                                               | Write | N3                                          |
| Add a reference                                             | Write | R6                                          |
| Remove a reference                                          | Write | R6                                          |
| Ask a question                                              | Write | Every party                                 |
| Answer a question                                           | Write | Q6                                          |
| Reply in a thread                                           | Write | Q6                                          |
| Withdraw a question                                         | Write | Q7                                          |
| Mark a thread read                                          | Write | The sender and the target                   |
| Archive or unarchive threads (dismiss)                      | Write | Each party, for itself (Q10)                |
| Delete threads                                              | Write | You; the sender of each (Q11)               |
| Decide                                                      | Write | The Driver                                  |
| Transfer the Driver seat                                    | Write | The Driver, you                             |
| Give or take the Driver grant                               | Write | You, on the consent page and the seat sheet |

Binding a session (B1) is no operation: it rides on the session record the host already sends.

## User stories

### Spine

1. As you, I create a task with no owner. Accept: it reads Open, shows needs an owner, and an Assign an owner entry joins the decision queue. Assigning an owner removes the badge and the entry.
2. As a task owner, I mark my task Done, Met. Accept: it succeeds while its story and siblings stay Open, and the story's rollup rises by one.
3. As a foreman, I close my story with two tasks Open. Accept: the story reads Done, Met. Both tasks stay Open with their owners, on the board and in the story's rollup.
4. As you, I let a story's foreman session go quiet for a day. Accept: the story shows needs a director and an Assign a foreman entry joins the queue. A prompt in that session removes both.
5. As you, I create an epic. Accept: recall refuses it with no end condition or with a past review date.

### Binding

6. As a provider, I start a session on CDE with a task's reference, and another on Tumpel with a story's. Accept: the board shows the CDE session as the task's owner and the Tumpel session as the story's foreman, and each read its item's brief at start.
7. As a provider, I start a session with a reference to an item that has an owner. Accept: the session is listed on the item as bound, and the owner stays.

### Stall

8. As a session, I ask a question about my task and keep adding notes. Accept: 60 minutes after asking, the task shows "waiting on a question", aged from the question, and the badge stays after each note. An answer clears it within one minute.
9. As a reader, I watch an epic pass its review date while it has a 2-hour-old open question from its owner. Accept: the badge shows "waiting on a question".

### Projects

10. As you, I make "my week" and add two stories and an epic. Accept: the lane shows them and every descendant. Adding a task already under the epic changes nothing. Removing that task is refused and names the epic.
11. As you, I see a stalled epic in two lanes. Accept: its state, badge and questions match in both lanes, and each lane's stalled counter includes it at the epic level.
12. As you, I archive a project, then a task joins one of its stories. Accept: the lane leaves the board, every item keeps its state, and the archived project's rollup includes the new task.

### Driver seat and decisions

13. As the Driver, I transfer the seat to a chat agent with the Driver grant. Accept: a Decide from my dashboard tab, opened before the transfer, is refused and names the new holder. The chat agent's Decide succeeds.
14. As you, I take the Driver grant from the holding chat agent. Accept: the seat returns to me, and that agent's next Decision note is refused, also after its tokens refresh.
15. As the Driver, I decide. Accept: the asker's question reads answered, the item gets one Decision note, the entry leaves the queue, and the answer webhook fires once. Repeating the call adds nothing.
16. As a session, I call Decide. Accept: recall refuses it under G3, also when the call carries a granted chat agent's token.

### Questions

17. As a provider, I receive an answer delivery twice. Accept: both carry the same `webhook-id`, so I wake the session once.
18. As a chat agent, I answer a thread addressed to a session. Accept: recall refuses.
19. As an asker, my answered thread gets a reply. Accept: it sits in To me until I open it, then in Answered.

### Notes, briefs and references

20. As a foreman, I add a Supervisor note to my story. Accept: each task's brief includes it under the story, no task timeline holds it, and a session bound to a task reads the same brief text that Read a brief returns.
21. As the Driver, I append a Decision note, then a Decision note that corrects it. Accept: the timeline and the brief show both, each with its kind, author and time.
22. As an owner, I link my task to a GitHub issue as implements. Accept: the card shows "0 of 1 implemented". When the issue closes as completed, it shows "1 of 1 implemented" and "ready to close", and the task stays Open. Linking a file as implements is refused.
23. As an epic owner session, I mark another owner's task under my epic Done. Accept: recall refuses, and the task keeps its state.

### Parity

24. Each intent in this doc gives the same result, or the same refusal naming the same rule, through the API the dashboard calls and through MCP, for the same caller. The spec says how that is checked; this doc asks for no new test suite.

## Non-goals

1. Starting, waking or stopping sessions. Providers do that; recall binds what they start and delivers webhooks.
2. Sharing a tracker between accounts. An account's tracker is its own, as its memories are.
3. Any change to the memory path (M1 to M4).
4. Export adapters to Linear, Jira or others. The tracker is the source of truth.
5. Editing or deleting a note.
6. Renaming, re-dating or unarchiving a project.
7. Saved views as items. A theme with no end is a board filter.
8. A rule that drops unfinished children when a parent closes.
9. Scheduled work. Starting work on a clock stays with the provider.

## What changed from the Tumpel design

This doc re-scopes `docs/pm-layer-product.md` in tumpel/.github, as merged with the architect rulings on its PRs 8 to 11. Rule ids are kept where the rule holds, so a reader can compare.

| Tumpel design                                                 | Here                                                                                                       |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Tenants, members, Owners                                      | One account, one person: you. No roles (Parties)                                                           |
| Agent named by its turn token; Driver refused on a turn token | Session named by its session id, a label; Driver refused on any session call and any device token (A1, A2) |
| Chat agent named by a member's OAuth grant                    | Chat agent named by its connector client id                                                                |
| Driver grant given by an Owner; seat falls to earliest Owner  | You give the grant on one connector sign-in; the seat returns to you when you take it (A2, D2, D4)         |
| Foreman: session with an Active subscription                  | Foreman: a session; inactive once it leaves the live sessions (S4)                                         |
| Start an agent on an item                                     | The provider starts it with one optional item reference; recall binds it (B1 to B4)                        |
| Six "Recall dependencies" across a service boundary           | Inbox changes I1 to I7 inside recall                                                                       |
| Decide as two writes across services, bound first (D9 to D11) | One transaction; no Deciding state (D9 to D11)                                                             |
| Withdrawal on session archive and on a member leaving         | Only the sender withdraws (Q7)                                                                             |
| Tumpel wakes the asking session with a turn                   | Recall delivers `answer.posted` for the answer and later replies; the provider wakes the session (Q4)      |
| References: issue, pull request, doc, file, item              | Adds the recall artifact; memories are never a target (R1, M3)                                             |
