# Agents

- Never list files in blob storage, for writing or for reading. Track them in a metadata table.
- Every call has a timeout. A retry backs off with jitter and has a maximum. Only a lost connection of a host is tried without end.
