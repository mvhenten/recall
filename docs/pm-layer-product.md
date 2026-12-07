# Project-management layer: product behaviour

| Field   | Value                                                                                                                                                                                     |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status  | Proposed                                                                                                                                                                                  |
| Scope   | Product behaviour and vocabulary of the spine, projects, the decision queue, questions, notes, references and grants, as recall serves them. The API and storage shape belong to the spec |
| Related | [Project-management views](pm-layer-ux.md), [Technical spec](pm-layer-spec.md), [README: Questions and answer webhooks](../README.md#questions-and-answer-webhooks)                       |

## Summary

Recall tracks work in four kinds of item. A task is one owner's work with one definition of done. A story is an outcome that a foreman directs, and it closes when the outcome holds. An epic is a bounded theme with an end condition. A project is a working set, such as "my week's work", that groups items and owns none of them. Each project has its own Work board, a left-to-right Kanban overview: configurable columns carry the flow, and rows group the project's cards by epic.

The decision queue gathers what waits on you: questions to you about an item and items that need an owner or a director. You answer it, or the chat agent you talk to answers it for you. Agents ask questions through recall's own question and answer threads, and a waiting question shows as a stall. Every item carries append-only notes with a kind, and typed references to issues, pull requests, docs, artifacts, files and other items. The dashboard and the MCP tools call the same operations of one TypeSpec API.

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

| Term       | Meaning                                                                                                                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item       | A task, story or epic. A project is a working set and holds items                                                                                           |
| You        | The person the account belongs to: the dashboard signed in through Access, or a host's CLI acting for no session                                            |
| Session    | A recall session record: a harness session on any host, on any provider. Its session id names it                                                            |
| Chat agent | A connector client: an MCP client that registered with recall's OAuth flow, such as a claude.ai conversation, acting for no session. Its client id names it |
| Owner      | The one party that answers for a task or an epic: you or a session                                                                                          |
| Foreman    | The session that directs a story                                                                                                                            |
| Portfolio  | Every story and epic in the account                                                                                                                         |
| Movement   | A transition, an edit, a note, a reference change, a thread post, or a prompt in a bound session, on an item or its descendants                             |
| Rollup     | Values recall derives on read from an item's descendants or a project's content                                                                             |
| Brief      | An item's compiled prompt (N4)                                                                                                                              |
| Saved view | A board filter. A theme with no end, such as "clear the backlog", is a saved view and never an epic                                                         |

## Parties

Recall has no tenants, members or roles. An account is one person, with the hosts and connector clients they signed in. The tracker lives in that account and is private to it. Three parties act in it:

| Party      | How recall knows the caller                                                           |
| ---------- | ------------------------------------------------------------------------------------- |
| You        | The dashboard's Access sign-in, or a device token on a call that names no session     |
| Session    | A call that names a session id recall can tie to the calling credential (A1)          |
| Chat agent | A connector OAuth token on a call that names no session it can tie to that credential |

A1: A call acts as a session only when the session id it names is tied to the calling credential: the credential that first synced the session record, which recall keeps from that first sync on. Any other session id is context only: it is recorded with the write, and the call acts as you (device token) or as the chat agent (connector token). The party only names the author; it never decides what the call may do.

A2: Recall has no Driver seat. The chat agent you talk to acts for you because you say so, and recall needs no mechanism for that. Every write is a plain write any caller on the account may make: you on the dashboard, a chat agent, a session or a device. No rule depends on the kind of caller.

## Spine items

### Fields a person sees

Every item shows: kind, title, state, owner or foreman, parent, last movement time, stall badge with reason and age, needs-an-owner or needs-a-director badge, open question count, rollup, references with their live state, the sessions bound to it, and its timeline of notes and transitions. Each kind adds one statement:

| Kind  | Statement          | Example                                                    |
| ----- | ------------------ | ---------------------------------------------------------- |
| Task  | Definition of done | The export answers CSV for one month, and a test reads it. |
| Story | Outcome            | A reader downloads their invoices.                         |
| Epic  | End condition      | Every host shows its version on the board.                 |

S1: A task's parent is a story or an epic. A story's parent is an epic or nothing. An epic has no parent.

S2: A task and an epic each have at most one owner: you or a session. A story has at most one foreman, a session. Foremen direct stories, and nobody else directs one.

S3: Every item starts Open. Creating an item requires its statement. An item may be created without an owner, and a story without a foreman. D6 decides whether it needs an assignment.

S4: Recall keeps the assigned foreman on the story. It marks the foreman inactive if Recall has no live record for the session or the last recorded activity is at least 24 hours old. Foreman liveness never puts a story in the decision queue. When a creation request supplies a session ID and omits an assignment, Recall assigns that session as story foreman or epic owner. For a task, Recall assigns that session as owner only if the parent has no session assignee.

Any caller creates an item of any kind and assigns or transfers its owner or foreman (A2).

S5: Any caller edits an item's title, statement or parent (A2). The timeline keeps the old value as an edit entry.

### States and transitions

Every item is Open, Blocked or Done. Done carries an outcome: Met or Dropped.

| From    | To            | Carries            |
| ------- | ------------- | ------------------ |
| Open    | Blocked       | A reason, required |
| Blocked | Open          | Nothing            |
| Open    | Done, Met     | Nothing            |
| Open    | Done, Dropped | A reason, required |
| Blocked | Done, Dropped | A reason, required |

S6: Any caller makes a transition (A2). A Blocked item whose statement holds returns to Open before Done, Met.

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
| 2     | No movement           | Nothing moved on it or its descendants for 60 minutes                                     | The last movement         | Anything moves                        |

T2: A recent movement never clears reason 1. An item that stops matching every row loses the badge.

T3: The board shows a badge within one minute of the moment its rule starts to hold and removes it within one minute of the moment it stops, while the board stays open.

## Projects

Any caller creates a project with a name. The name is fixed at creation.

A project is Open, Inactive or Archived. The dashboard calls Open "Active" and Inactive "Not active". Any caller marks an open project inactive and an inactive project open again. Marking a project with the state it already has changes nothing. An inactive project is parked: it keeps its board, and it still takes additions and removals.

Any caller adds items to an open or inactive project and removes them. An added item brings all its descendants, now and later. That set is the project's content.

Adding an item already in the content succeeds and changes nothing. Removing an item that is in the content only through an added ancestor fails, and the refusal names that ancestor.

Any caller archives an open or inactive project. Archiving moves the project to the Archived group of the project list and leaves every item as it was. Archiving is final: an archived project refuses additions, removals and a change of state. Its content and rollup stay derived on read, so they show later changes to its items and new descendants.

W5: A project's rollup is "Met tasks of all tasks" over its content, with each task counted once.

W6: An item can sit in many projects. These follow the item and read the same on every board: state, owner or foreman, badges, open questions, notes, references and the item's rollup. These belong to one project: the project's rollup, its counters, and the card's list of the other projects that hold the item. An item that belongs to no project appears on no board.

W7: A project's stalled counter counts the items in its content that carry a stall badge. A board row's stalled counter counts the row's cards at the board's current level that carry one. The open question counter counts distinct open questions on any item in the content.

## Board columns

F1: The Work page lists the projects under Active, Not active and Archived, with no cards. Each project has a board, a left-to-right Kanban overview of where its work stands, and its columns carry the flow. At the Epics level the board has one row with the project's epics. At the Stories and Tasks levels it has one row per epic in the project and a No epic row for the cards under no epic of the project. A card sits in exactly one column, the same one on every board that shows it (W6).

F2: The account has one column set, shared by every board and every row, so the columns line up across projects and epics. The default set is To do, Planned, In progress, Review and Done. Until the set is first edited, the board shows the defaults.

F3: Each column holds one class of state. An Open column holds Open and Blocked items, and a Done column holds Done, Met and Done, Dropped items. Among the defaults, To do, Planned, In progress and Review hold Open, and Done holds Done. A column's class never changes; a new column is added instead.

F4: Any caller adds, renames, reorders and hides columns, and shows a hidden one again (A2). Names are unique and 1 to 40 characters long, and a set holds at most 12 columns. Recall refuses to hide the last visible Open column or the last visible Done column, so every state always has a visible column.

F5: An item that was never moved sits in the first visible column of its class: a new item in the first Open column, and a Done item in the first Done column. Moving a card to another column of the same class places it there, and the move is movement (T1). Any caller moves a card, as for transitions (S6). Moving an Open card into a Done column marks it Done, Met. Done is final, so no card moves from a Done column to an Open one (S7). Blocking or unblocking leaves a card in its column, and the card shows Blocked as its state. A Meet or Drop made any other way places the item in the first visible Done column.

F6: Hiding a column keeps its items placed in it. Each row then shows how many of its cards sit in hidden columns, and that count opens their list. Showing the column again puts them back on the board. A hidden column takes no new card.

F7: Columns change nothing else. States, stalls, rollups and the decision queue read as before.

## Decisions

D5: You own the portfolio: you assign owners and foremen, may transition and transfer any item, and answer the decision queue, yourself or through the chat agent you talk to. You assign a foreman and never direct a story.

### Decision queue

D6: The decision queue holds three kinds of entry:

| Entry            | Enters when                                                                                                     | Leaves when                                                             | Answered by      |
| ---------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------- |
| Question         | A question to you about an item                                                                                 | Its answer and its decision note both exist                             | Decide           |
| Assign an owner  | An Open task or epic has no owner. A task qualifies only if its parent is an epic or a story without a foreman. | It has an owner, is Blocked or Done, or its parent story gets a foreman | Assign an owner  |
| Assign a foreman | A story is Open or Blocked with no foreman                                                                      | It has a foreman or is Done                                             | Assign a foreman |

The queue excludes assignment entries for items that belong to one or more projects, directly or through an ancestor, when all those projects are Inactive or Archived. An item shows needs an owner or needs a director exactly while it is eligible for an assign entry.

D7: The queue lists entries oldest first by the time each entered. Entries with the same time keep the order recall received them in. An entry keeps its place until it leaves.

D8: A question to you enters the queue when its subject is an item.

D9: Decide is one operation on a question entry. It posts the answer to the asker and appends a Decision note with the same text to the subject item. Thread and note live in the same account's store, so Decide writes both in one transaction.

D10: A Decide with the same text as a decision already made returns that decision and writes nothing. A Decide with different text is refused and shows the decided text and its author.

D11: Since both halves commit together, an entry is never half decided: it leaves the queue when Decide commits.

D12: You can reply to a question before deciding. A reply keeps the entry in the queue.

D13: The queue lists the questions decided in the last 7 days below the open entries, newest first, each with its decision.


## Questions

Q1: Questions, answers and replies are recall's inbox threads, extended as [Inbox changes](#inbox-changes) lists: one question, at most one answer, then replies, in one thread. The tracker reads and writes the same threads the inbox tools serve; there is no second store of threads.

Q2: Every message carries an envelope: sender, target, kind (question, answer or reply) and thread id. A sender or target is you, a session or a chat agent. A question can carry a subject, such as an item. The spec names each party and item by URI.

Q3: Recall sets every sender from the caller as [Parties](#parties) reads it. A chat agent's message names its client, and readers see it as that client acting for you. The answering party is the sender of the answer.

Q4: Delivery rule: a question that carries a session id, its wake address, is delivered, as today, whoever posted it; the wake address is a label that routes the delivery and grants nothing. For it, recall delivers `answer.posted` once for its answer and once for each later reply not posted with that same session id, to the webhooks the account registered for `answer.posted`, signed per [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md) as today. Each delivery carries the question's session and the new message, so the provider that started that session wakes it with no change to its receiver. A question without a session id has nothing to wake, and its thread is read in the inbox. Recall wakes no session itself. A delivery the receiver accepts (2xx) marks the thread read through the delivered message for the asking session, when that session asked it as a tied Session party.

Q5: You, a session or a chat agent asks. Ask the owner on an item targets its owner or foreman at the moment of asking.

Q6: Any caller answers, and a question takes one answer. One about an item is answered only by Decide, so its answer and Decision note commit together. Any caller replies.

Q7: A question stays open until answered or withdrawn. Any caller withdraws it. A withdrawn thread is final and never enters the decision queue. Withdraw and Decide commit in the same store, so whichever commits first wins: a decided question can no longer be withdrawn, and Decide on a withdrawn one is refused.

Q8: Every thread a reader takes part in sits in one inbox list, checked in this order:

1. To me: it is open and targets the reader, or you when the reader is a chat agent. Or it holds a reply the reader has not read. The target reads through the answer.
2. From me: the reader sent it and it is open.
3. Answered: every other thread.

Opening a thread marks it read for that reader. An answered thread with an unread reply sits in To me until read, then in Answered.

Q9: A question can offer up to 6 options. It is answered in text as before, or by picking one, or by Yes or No when it offers none, and the pick is the answer's text, under the one-answer rule of Q6. For a question to you about an item, the pick is a Decide (D9).

Q10: Dismiss is archive: there is no third primitive. A reader archives a thread for itself alone. The thread leaves that reader's three lists for Archived and is marked read for that reader. The reader unarchives it again, and a new answer or reply brings it back to every reader who archived it. Archive changes nothing for anyone else and nothing about the thread.

Q11: Delete removes a closed thread for everyone: the question, its answer, its replies and every reader's read and archive state. Any caller deletes a closed thread. A thread is closed once answered or withdrawn. Recall refuses to delete an open question, so a deletion never strands a decision queue entry or a session waiting on an answer. A delete delivers nothing, and since nothing can be posted to a deleted thread, it never wakes a session later. A decision made on a deleted thread stays: its Decision note on the item and its row in the decision history.

Q12: Archive and delete take 1 to 100 threads in one call, each named once. Either every one of them succeeds, or nothing changes and recall names each refused thread with its rule.

### Inbox changes

The inbox as the [README](../README.md#questions-and-answer-webhooks) describes it requires a session id on every question, threads a reply by its parent id, treats any reply as the answer, expires a message after 30 days and evicts read messages past 1,000. The tracker needs these changes to it, which are now recall's own design work rather than a dependency on another service:

1. I1: A question carries a target: you, a session or a chat agent (Q2, Q5, Q6, Q8, D6).
2. I2: A question can come from a sender with no session: you or a chat agent (Q2, Q5).
3. I3: Any caller withdraws an open question. The thread reads withdrawn and final, and an answer to it is refused (Q7).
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

N3: Any caller writes any kind on an item. The composer opens on Choice on an item you own and on Supervisor otherwise, and the author changes the kind before adding. Decide writes its Decision note itself.

N4: An item's brief has two parts. First the item: kind, title, statement, state, owner or foreman, references with live state, then its notes oldest first. Then each ancestor, nearest first: kind, title, statement, then its Supervisor and Decision notes oldest first. The brief references ancestor notes, and recall copies no note to a child. A project never enters a brief, and neither does a memory (M3).

N5: A brief over the size the spec sets leaves out the item's Choice notes, oldest first, until it fits, and states how many it left out. Supervisor and Decision notes never leave. A brief that still does not fit is refused, naming its size and the limit.

N6: A bound session (B1) and a foreman read the item's brief through Read a brief. Both get the same text for the same item at the same moment. Starting a session for an item is the provider's act: it starts the session with the item's reference, and the session reads the brief.

N7: A kind that grows its own lifecycle, queries or constraints becomes its own primitive through a design change.

## References

R1: A reference is a typed link from an item to a URI: a GitHub issue, a GitHub pull request, a doc, a recall artifact, a file, or another item. The types form a closed set. Each type accepts some target kinds and rolls up by its own rule:

| Type       | Targets                   | Rollup on the item                                                                                                                                                                                                                    |
| ---------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| implements | Issue, pull request, item | "k of n implemented". n counts every implements reference. k counts an item Done, Met; an issue or pull request never counts (R3). With n of n on an Open item, it adds "ready to close". With no implements reference, no line shows |
| blocks     | Issue, pull request, item | "blocks n". n counts references whose target is unfinished while the item is not Done. A target item shows "waiting on" the item for as long as it counts. Recall writes nothing to an external target                                |
| reviews    | Pull request, artifact    | An artifact's open comment count on its current version. A pull request shows as its link                                                                                                                                             |
| mentions   | Any                       | No rollup. The link shows its target's state                                                                                                                                                                                          |

R2: An unfinished target is an item not Done, or a target that reads Unknown. An issue or pull request is never unfinished, since recall reads no GitHub state.

R3: Each target shows its live state: an item as its state; an artifact as its current version and open comments. An issue, a pull request, a doc or a file is a stored URL with its kind, shown as a link with no state (File). Recall makes no call to GitHub. An item or artifact that no longer exists shows Unknown, and Unknown counts as unfinished.

R4: References never change a state. "Ready to close" and "waiting on" are hints, and the owner or foreman still transitions.

R5: The rollup shows on the card and in the item's header. The item lists each link under its type with its live state.

R6: Any caller adds and removes references. Each change is movement and shows in the timeline.

## Grants

G1: Recall checks every rule in the Worker, inside the transaction that commits the write, and the dashboard and the MCP tools call the same operations of one TypeSpec API, so both clients get the same answer. Every refusal names the rule the caller fails.

G3: A session may do anything any other caller on the account may do. No rule refuses a write because of the kind of caller.

## Operations by intent

Each intent is one operation in `typespec/main.tsp`, with one MCP tool and, where the CLI has a use for it, one CLI command. [Project-management views](pm-layer-ux.md) maps each control to these intents. The spec names each operation.

Any caller on the account may make every one of them (A2, G3).

| Intent                                                      | Kind  |
| ----------------------------------------------------------- | ----- |
| List projects with rollups and counters                     | Read  |
| List the projects that hold an item                         | Read  |
| List items, by kind, text, parent, state, badge, project    | Read  |
| Get an item with rollup, live references and bound sessions | Read  |
| List an item's timeline, by kind                            | Read  |
| Read a brief                                                | Read  |
| Search reference targets                                    | Read  |
| List threads, by inbox list, subject or target              | Read  |
| Get a thread                                                | Read  |
| Get the decision queue                                      | Read  |
| Create a project                                            | Write |
| Archive a project                                           | Write |
| Mark a project active or inactive                           | Write |
| Add items to a project                                      | Write |
| Remove an item from a project                               | Write |
| List the board's columns                                    | Read  |
| Add, rename, reorder, hide or show a column                 | Write |
| Move a card to a column                                     | Write |
| Create an item                                              | Write |
| Edit an item                                                | Write |
| Transition an item                                          | Write |
| Assign or transfer an owner or foreman                      | Write |
| Append a note                                               | Write |
| Add a reference                                             | Write |
| Remove a reference                                          | Write |
| Ask a question                                              | Write |
| Answer a question                                           | Write |
| Reply in a thread                                           | Write |
| Withdraw a question                                         | Write |
| Mark a thread read                                          | Write |
| Archive or unarchive threads (dismiss)                      | Write |
| Delete threads                                              | Write |
| Decide                                                      | Write |

Binding a session (B1) is no operation: it rides on the session record the host already sends.

## User stories

### Spine

1. As you, I create a task with no owner. Accept: it reads Open, shows needs an owner, and an Assign an owner entry joins the decision queue. Assigning an owner removes the badge and the entry.
2. As a task owner, I mark my task Done, Met. Accept: it succeeds while its story and siblings stay Open, and the story's rollup rises by one.
3. As a foreman, I close my story with two tasks Open. Accept: the story reads Done, Met. Both tasks stay Open with their owners, on the board and in the story's rollup.
4. A story has a foreman whose session has been idle for more than 24 hours. Accept: the card shows the same foreman as inactive. The story has no Assign a foreman entry.
5. As you, I create an epic. Accept: recall refuses it with no end condition.

### Binding

6. As a provider, I start a session on CDE with a task's reference, and another on Tumpel with a story's. Accept: the board shows the CDE session as the task's owner and the Tumpel session as the story's foreman, and each read its item's brief at start.
7. As a provider, I start a session with a reference to an item that has an owner. Accept: the session is listed on the item as bound, and the owner stays.

### Stall

8. As a session, I ask a question about my task and keep adding notes. Accept: 60 minutes after asking, the task shows "waiting on a question", aged from the question, and the badge stays after each note. An answer clears it within one minute.
9. As a reader, I watch an item that has not moved for 2 hours while it has a 2-hour-old open question from its owner. Accept: the badge shows "waiting on a question".

### Projects

10. As you, I make "my week" and add two stories and an epic. Accept: its board shows them and every descendant. Adding a task already under the epic changes nothing. Removing that task is refused and names the epic.
11. As you, I see a stalled epic on two project boards. Accept: its state, badge and questions match on both boards, and each project's stalled counter includes it.
12. As you, I archive a project, then a task joins one of its stories. Accept: the project moves to Archived, every item keeps its state, and the archived project's rollup includes the new task.

### Decisions

13. As you, I tell my chat agent to decide a question in the queue. Accept: its Decide succeeds, and no grant or seat is involved.
14. As a chat agent, I add a board column through the connector or `recall mcp`. Accept: every reader sees the column.
15. As you, I decide. Accept: the asker's question reads answered, the item gets one Decision note, the entry leaves the queue, and the answer webhook fires once. Repeating the call adds nothing.
16. As a session, I call Decide. Accept: it succeeds, with the session as author (A2).

### Questions

17. As a provider, I receive an answer delivery twice. Accept: both carry the same `webhook-id`, so I wake the session once.
18. As a chat agent, I answer a thread addressed to a session. Accept: recall refuses.
19. As an asker, my answered thread gets a reply. Accept: it sits in To me until I open it, then in Answered.

### Notes, briefs and references

20. As a foreman, I add a Supervisor note to my story. Accept: each task's brief includes it under the story, no task timeline holds it, and a session bound to a task reads the same brief text that Read a brief returns.
21. As you, I append a Decision note, then a Decision note that corrects it. Accept: the timeline and the brief show both, each with its kind, author and time.
22. As an owner, I link my task to a GitHub issue as implements. Accept: the card shows "0 of 1 implemented" and the issue shows as its link. Linking a file as implements is refused.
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

| Tumpel design                                                 | Here                                                                                                  |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Tenants, members, Owners                                      | One account, one person: you. No roles (Parties)                                                      |
| Agent named by its turn token; Driver refused on a turn token | Session named by its session id, a label (A1)                                                         |
| Chat agent named by a member's OAuth grant                    | Chat agent named by its connector client id                                                           |
| Driver seat and grants                                        | No seat: the chat agent you talk to acts for you because you say so (A2)                              |
| Foreman: session with an Active subscription                  | Foreman: a session; inactive once it leaves the live sessions (S4)                                    |
| Start an agent on an item                                     | The provider starts it with one optional item reference; recall binds it (B1 to B4)                   |
| Six "Recall dependencies" across a service boundary           | Inbox changes I1 to I7 inside recall                                                                  |
| Decide as two writes across services, bound first (D9 to D11) | One transaction; no Deciding state (D9 to D11)                                                        |
| Withdrawal on session archive and on a member leaving         | Any caller withdraws (Q7)                                                                             |
| Tumpel wakes the asking session with a turn                   | Recall delivers `answer.posted` for the answer and later replies; the provider wakes the session (Q4) |
| References: issue, pull request, doc, file, item              | Adds the recall artifact; memories are never a target (R1, M3)                                        |
