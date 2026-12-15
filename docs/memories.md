# Memories, tags and scope

A memory has a kebab-case `name` (unique per user), a `description`, a `type` (`user`, `feedback`, `project` or `reference`), a markdown `body` and a set of `tags`.

Tags scope memories. `recall save` tags a memory with the current repo, `repo:<host>/<owner>/<repo>`, taken from the git remote: SSH and HTTPS remotes give the same tag, and a worktree gives its repo's tag. `--global` tags it `global` instead, and `--tag` adds free-form tags. Outside a repo, `save` needs `--global`.

Searching everything is the default. Scope is a sort key, not a partition: `recall search` covers every memory and ranks the ones carrying the current repo tag or `global` above the rest, so an answer that lives in another repo is below them rather than missing. `--scope a,b` narrows to those tags when you want it to. `recall list` lists every memory unless `--tag` narrows it.

Search is hybrid: it ranks by embedding similarity and by full-text match, then fuses the two rankings (reciprocal rank fusion, k = 60). `--mode vector` or `--mode text` uses one ranking. `--min-score` (default 0.55) is the cosine similarity a vector match must reach before fusion; hybrid scores are fusion values near 0.03, not cosines. Full-text search skips common English words such as "the" and "and", so a memory that shares only those with the query never matches, while an exact identifier still does. Search hits do not count as recalls; only a deliberate read (`recall get` or the `recall_get` tool) does, so each memory carries a recall count and the time it was last recalled.

`recall search` answers `{count, results, scopes}`: `count` is every match, `results` the first 25 ranked, and `scopes` every tag the whole match set carries with a count each, so the counts sum to `count`. A count in the hundreds is the signal to narrow with `--scope <one of them>` rather than page. The terminal prints a line per result and not 25 bodies; `recall get <name>` reads the one that looks right. The `recall_search` tool answers five, because a result carries the whole memory and that comes out of the agent's context window.

`recall inject` is the prompt hook's own path: it takes a query and answers at most ten memories without their bodies, ranked the same way, in one search of the corpus, one read of the tags the matches carry, and one read of the rows it shows.

A memory lives in its account's own Durable Object.

```bash
recall save note.md                 # frontmatter: name, description, type, tags
echo "two spaces" | recall save --name indent --description "indent style" --type feedback --global
recall search how do we cache builds
recall search --scope global,writing how do we cache builds
recall search --mode text ERR_4521  # exact identifiers
recall list --since 2026-10-01
recall get indent
recall edit indent --tag style      # no field flags opens $EDITOR
recall delete indent
recall --json search cache          # machine output
```
