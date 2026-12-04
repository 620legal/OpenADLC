-- GitHub's numeric id of each repository OpenADLC works in, as a decimal
-- string, the way the install keeps a repository id elsewhere. A repository
-- GitHub transferred or renamed keeps its id and changes its name, so the
-- bridge follows a move by this id, never by a name: a delivery under the old
-- name, or a different repository that later takes it, never moves the row
-- (`apps/bridge/src/repo-move.ts`, docs/adr/0104).
--
-- Null until GitHub is asked: the reconcile fills it from the row's stored
-- name, as does the first delivery that names the repository. A row with no
-- id works as before. The index covers removed rows too, so one GitHub
-- repository is never two rows.
alter table repos add column if not exists github_id text check (github_id ~ '^[1-9][0-9]*$');
create unique index if not exists repos_github_id on repos (github_id) where github_id is not null;
