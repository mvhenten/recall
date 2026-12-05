# Project-management layer: technical spec

| Field   | Value                                                                                         |
| ------- | --------------------------------------------------------------------------------------------- |
| Status  | Placeholder                                                                                   |
| Scope   | The contract, storage and wire shape of the layer the product and views docs describe         |
| Related | [Product behaviour](pm-layer-product.md), [Project-management views](pm-layer-ux.md)          |

This spec is written in a follow-up commit on this pull request. It settles, against recall's code as it stands:

- The models, operations and problems in `typespec/main.tsp`, and the MCP tool and CLI command each operation maps to.
- The tracker's tables in the account's Durable Object, apart from every memory table (M1 to M4).
- Party and item URIs, and how the Worker classes a caller as you, a session or a chat agent (A1, A2).
- The session record's optional spine reference and how a bind is applied (B1 to B4).
- The inbox changes I1 to I7, the reply event's name and payload, and closed-thread retention.
- How the board meets the one-minute badge rule (T3) on a server-rendered dashboard.
- The GitHub read credential for live reference state (R3).
