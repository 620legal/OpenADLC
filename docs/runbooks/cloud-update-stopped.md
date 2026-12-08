# A cloud install's update stopped partway

A Google Cloud install rolls a release in three parts, the console, then
hostd on the host, then the bridge, either from Settings → System (self-update)
or with `openadlc cloud update`. This is for when that stopped before the end.

## How you know

- Settings → System's OpenADLC row, or a card in Needs you, says the update
  failed or stopped, naming the part it reached: "checking images", "waiting",
  "console", "host", "bridge".
- `openadlc cloud update` stopped and printed "What is left, in order:" with
  commands.
- The console, the bridge and the host report different releases: the row
  shows each part's image.

The row, or `openadlc cloud update`, saying a release's tag "names sha256:… now, not
sha256:…, the digest … recorded" is not a stop: the recorded digest is what
is checked and rolled. Someone who can write the repository's packages pushed
that tag again; find who on the package's page, and the audit log has
`openadlc.release_tag_moved` for a run that saw it.

## What to check first

A host made before the rename to OpenADLC and not renamed since has its files
under `/var/lib/fleet` and runs hostd as `fleet-hostd`: read those names for
the ones below until it is ([rename-gcp-host.md](rename-gcp-host.md)).

1. **Which parts run which release.** The failure says it; or read each part.
   For the console and the bridge, read the revision that serves, not the
   service's template: a roll whose revision never became ready leaves the
   template on the new image while the old one still serves.

   ```bash
   for part in console bridge; do
     revision=$(gcloud run services describe <prefix>-$part --region <region> --project <project> --format='value(status.latestReadyRevisionName)')
     gcloud run revisions describe "$revision" --region <region> --project <project> --format='value(spec.containers[0].image)'
   done
   gcloud compute ssh <host> --zone <zone> --project <project> --tunnel-through-iap -- 'cat /var/lib/openadlc/hostd-image /var/lib/openadlc/hostd-image.started'
   ```

   Each should be `<region>-docker.pkg.dev/<project>/<prefix>-ghcr/orzelig/openadlc/<image>@sha256:…`, or, for a release up to v0.1.43, `…-ghcr/620legal/openadlc/<image>@sha256:…`: a transfer does not move a container package, so those releases' images stayed under the name they were published under (docs/adr/0105-a-release-is-found-under-the-name-it-was-published-under.md). The host's unit takes either; one under any other path is passed over.
2. **Whether hostd is up.** `gcloud compute ssh <host> --zone <zone> --project <project> --tunnel-through-iap -- 'sudo systemctl status openadlc-hostd --no-pager | head -20'`. A unit that keeps restarting with a pull error is a host that can't fetch the release's image: check the mirror (`gcloud artifacts repositories describe <prefix>-ghcr --location <region> --project <project>`) and that the release's packages are public.
3. **Whether the release's images check out.** If the stop was at "checking images", the failure names the image and gh's reason. A release whose images fail the check is never taken; that's not something to work around. A release takes each image by the digest it recorded in its `images.json`, so a stop saying "the digest … recorded, cannot be pulled" is a version deleted from the package since (the package's page lists its versions): it can't be put back, so the way on is a later release, or `--release` past this one by hand. A release from before releases recorded their digests (v0.1.2 to v0.1.4) is taken by its tags, so for one of those a tag pushed again onto another image stops it at the check in the same way.
4. **Whether it stopped on the repository's id.** A stop that says "is expected to be repository id …" names two ids: the one the install expects (OpenADLC's own, the module's `release_repository_id`, or the one the bridge recorded) and the one GitHub or the attestation gave. That is another repository under the release repository's name, a namesake that took a freed name, not the one the install updates from. Don't point the install at it: don't change `release_repository_id` or `release_repository` to make the stop go away. `gh api repositories/<expected id> --jq .full_name` names where the expected repository is now, if it still exists.
5. **Whether the repository moved.** A stop that says "has moved to <new owner>/<name> (the same repository, id …)" is the repository renamed or transferred: GitHub answers the old name under the new one, with the id the install expects. A cloud install does not follow it on its own, since the module and the host's mirror path name the repository.

## What to do

- **To finish the same release:** run `openadlc cloud update --release <tag>` from a machine with the install's settings (`openadlc cloud pull --bucket <bucket>` first, if it has none). It checks the images again and rolls only the parts not already on the release, by what the console's serving revision runs and the image hostd last started on, ending with the bridge. Pause work first (Settings → Pause work) when hostd is not on the release yet: restarting it ends the tasks running on the host.
- **To go back:** the failure names the image each rolled part ran before, with the command that puts it back: self-update's record and card, and what `openadlc cloud update` printed. Where it could not read one, read it with check 1's commands first. Put the console and the bridge back with `gcloud run services update <prefix>-<part> --region <region> --project <project> --image <that image>`. For the host, when it ran a release image, write that into `/var/lib/openadlc/hostd-image` over IAP (`sudo sh -c 'echo <that image> > /var/lib/openadlc/hostd-image'`) and `sudo systemctl restart openadlc-hostd`; when it ran the module's `hostd_image` (a tag, on a fresh install), remove both `/var/lib/openadlc/hostd-image` and `/var/lib/openadlc/hostd-image.started` instead, since the host falls back to the image hostd last started on, the new release, before `hostd_image`. Going back is safe only if no part of the newer release started: the bridge and hostd migrate the database as they start, and migrations don't go back. If the bridge or hostd already ran the new release, finish it instead.
- **A repository that moved** (check 5). This resets the host, which ends every task running on it; plan it as you would [rename-gcp-host.md](rename-gcp-host.md)'s step 3.
  1. **Pause work** (Settings → Pause work) and wait for the running tasks to finish, or accept that they end.
  2. **Set both settings**, in the install's settings (`openadlc cloud pull --bucket <bucket>` first, if this machine has none): `release_repository` to the new name, and `release_repository_id` to the id the stop names, even when it was empty before. The id is what holds releases to this repository: OpenADLC's own pin in the code and the id the bridge recorded both belong to the old name, so with the name changed and no `release_repository_id` the next update would take the id from GitHub's answer for the new name again, a first use, rather than check it against the one it had.
  3. **Run `openadlc cloud plan`, then `openadlc cloud apply`.** The new name changes the mirror path in the host's cloud-init, so the plan shows `google_compute_instance.host` changed in place, not replaced; a plan that replaces it is not this change, so stop and find out why. The apply gives the bridge the new name and id (a new revision of the bridge's service, on the image it already runs), and resets the host once on the new cloud-init. `/var/lib/openadlc/hostd-image` and `hostd-image.started` still name the old path, so the host passes over both and starts hostd on the module's `hostd_image`: the image hostd ran, which the apply read back into the settings, under the old path. If the mirror can no longer pull that path once the packages have moved, hostd does not start (check 2 shows the pull error); go on to step 4, which puts it on a release under the new path.
  4. **Run `openadlc cloud update --release <the first release cut after the move>`.** Self-update does not do this step: the release the install runs was signed under the old name, so its images fail the name check against the new one, and Settings → System's row says which release the install runs "is not known" and to move it onto one by hand. That is expected here, not a new failure. A release signed before the move fails the same way, so take the first one cut after it. Once the update has rolled every part, resume work.
- **A namesake** (check 4): change nothing about where the install takes releases from. The install stays on the release it runs, safely; it refuses every release made in the other repository.
- **A host back on its fallback image** (`hostd-image.started` older than the file): the pull of the new image failed. Fix the cause in check 2, then restart `openadlc-hostd`.

## If that does not work

- Pause work in Settings, so no task starts while parts differ.
- Restore the database from the backup taken before the update, if a migration went wrong: `docs/self-hosting.md`, Backup and restore.
- Record what you saw in an issue, with the failure text and each part's image.
