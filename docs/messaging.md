# Messaging between hosts

A Claude Code session on one host can message one session, or every session, running on another host signed in as you. Messaging stays off until you turn it on, on each host that takes part.

```bash
recall config set messaging.enabled true
recall devices                                        # the host names you can address
recall sessions                                       # the session handles you can address
recall send desktop-9f8a "the build is green"
recall send desktop "the build is green"
recall send core "the build is green"                  # the label the dashboard gave that host
echo "the build is green" | recall send desktop
recall order core "pull main and rerun the migration"  # one session there, not all of them
recall listen --status                                # who can receive here, and who cannot
```

`<to>` is a session handle as `recall sessions` prints it, which reaches that one session, or a host, which reaches every live session on it and is named by its label, its device name or its device id. The message arrives as a user turn. Claude addresses the same hosts and sessions through the `recall_send` MCP tool, registered only while messaging is on.

## News and orders

`recall send` is news: every session the host has registered reads it. `recall order` is an instruction one of them carries out, and the other sessions there never see it. Use news to tell a host something and an order to have something done, because news sent to a host running three sessions is three sessions each doing the work and each answering.

```
$ recall order core "pull main and rerun the migration"
order 4f2c… taken by ip-10-0-7-31-9f8a on core
```

News is published, not delivered: it goes to the sockets attached the moment it is sent, and nothing is kept for a session that starts later. An order nobody took is an error, not a quiet success. The command says which happened: no host is listening as that device, the host is listening and no session took the order, or the host has no session that can act on it. It exits non-zero, and nothing is left behind for a later session, so sending it again never runs the work twice. `recall_order` is the same verb as an MCP tool, with the same reasons. Both sides share one window: the sender waits ten seconds for a receipt, and a host starts a write only while five seconds of that window are left. `TAKER_WINDOW_MS` in `src/mailbox.ts` and `ORDER_WALK` in `cli/src/sessions.rs` hold that arithmetic.

A name or label two hosts answer to is refused, naming both. Only the device id, which is unique, settles an address on its own.

Each message arrives under one line naming where it came from and what to answer: `[recall from core/ip-10-0-7-31-9f8a; reply with recall_send to "ip-10-0-7-31-9f8a"]`. A send that knows which session it runs inside names that session's handle, and the reply goes back to it alone; otherwise it answers on the device id, which reaches every session on that host. A message typed into the dashboard has no device behind it, and its line says it has no reply address.

A handle is the host's device name, a dash and the first four characters of the session id, so `desktop-9f8a` names one session and `desktop` the whole host. The name Claude Code gave the session reaches it too. A host answers before a session does, so a string that names both reaches the host.

## The listener

The plugin runs the listener. At session start the hook writes the session's registry file under `$XDG_RUNTIME_DIR/recall/sessions/` and runs `recall listen --ensure`, which starts a background daemon unless one already holds the lock. The daemon carries this host's sessions to the service: their records, their usage and their transcript lines. Messaging is the inbox alone, so a host that opted out runs the carrier and holds no messaging socket.

Delivery rides on Claude Code's cross-session inbox, behind the server-side gate `agents_cross_session_inbox`. With the gate off, a session gets no inbox socket, so news sent to such a host expires unread and an order is reported as taken by nobody.

`recall listen --status` says why a host cannot receive: whether messaging is on and whether a listener holds the lock, then one line per running session: `registered` with the pid that receives, `off`, `no-inbox`, `adopted`, or the error a failed registry write raised. Add `--json` for the same report as a document.

The mailbox stores no message: a send pushes to the sockets attached at that moment, and revoking a device closes its sockets as part of the revocation. A message carries at most 32 KiB.
