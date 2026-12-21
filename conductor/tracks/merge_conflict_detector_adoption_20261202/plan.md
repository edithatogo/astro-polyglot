# Read-only merge-conflict detector adoption

## Scope

Add `.github/workflows/merge-conflict-reconcile.yml` as a small caller of the
shared reconciliation workflow in `edithatogo/repository-standards`. This task
owns that new file and this adoption record. Existing CI, dependency, release,
security and Conductor work retains its current ownership.

Both the reusable-workflow reference and its `standards_revision` input are
pinned to `aeacff32cb94f989d5bd8a6b71ae4721b1fbaac1`. The shared source is
`.github/workflows/reusable-merge-conflict-reconcile.yml` at that revision.

The caller observes pull-request and default-branch changes, check completion,
manual requests and a daily reconciliation schedule. It grants only
`contents: read` and `pull-requests: read`, inherits no secrets and has no local
steps that execute pull-request code. The shared implementation supplies the
bounded job timeout. Reconciliation workflows are excluded from their own
workflow-run wakeups.

Results and bounded proposals remain advisory artifacts. This adoption grants
no branch write, PR update, merge, model execution, release or publication
authority. It does not resolve or rebase existing conflicting pull requests.

## Task and acceptance

- [x] Inspect the current default revision
      `1bfa2a1b5ddf1962a4cb22a05228a46e491a380c`, its actual Git tree
      `796b275b3a01f6cfff63125d300461cdd2669bfa`, applicable contribution rules and
      current open-PR file ownership. The caller path was absent and unclaimed.
- [x] Render the caller using the canonical renderer at the same immutable
      standards revision. Keep existing workflows and package files unchanged.
- [x] Complete static caller-boundary validation using Python 3.15.2 and
      PyYAML 6.0.3: unique YAML keys, matching immutable pins, required events and
      default branch, read-only permissions, no local steps or inherited secrets,
      serialized concurrency, self-recursion exclusions and the shared source-only
      checkout with a 12-minute timeout all passed.
- [ ] Commit this scoped task using the conventional `ci` prefix and attach
      its task/evidence note with Git Notes, as required by `conductor/workflow.md`.
- [ ] Publish a reviewable PR while central qualification is pending; observe
      applicable native consumer checks on the actual head. Merge only after central
      qualification and the applicable consumer gates pass.
- [ ] After normal integration, observe the receiving-main reconciliation
      result and retain its source/run identity. Do not claim deployment from source
      preparation or an unchanged renderer test alone.

The shared renderer and implementation have their own focused regression
qualification. This consumer changes no TypeScript, package dependency or
renderer behavior. Existing test, strict typing, lint, formatting, coverage and
bundle-size gates remain intact; unavailable local or pending native checks
must be reported explicitly.

## Evidence status

Source preparation and local boundary validation are complete. The caller is
1,237 bytes with SHA256
`b2d32c4b4227ce3ade9444505cedb7c01cd88d47301ea447cd3ff585b17aafe3`.
The renderer's source blob is `1454fd02bcfea354e8a46015540e683abd3e342e`;
the shared workflow's source blob is
`8f05c4e0f48445c1c45da0027a9f3541a2dd49f2` at the pinned standards revision.

Application dependencies were not installed and application tests/builds were
not run locally for this additive workflow change. Local `actionlint` and
`zizmor` were unavailable. Native consumer checks, integration and receiving-main
verification remain pending. No existing track is marked complete or archived
by this adoption.

## Current shared implementation — P8

The receiving target for this PR is now central commit `815472862ddc38564816363f1d7d98a9a83306dd`,
built from implementation source `521a9fdce31ffec7995f66caf545c18e4e472024`. This supersedes the
prior receiving pin recorded above; earlier native validation and limitations
remain historical evidence for the unchanged consumer application source.

The current generated caller has SHA-256 `b37f2d2dc9529984fa4344798b0f81b156fff1c3ef44cacbc79c99b020fb33f1`
and Git blob `b6026f5074633270fee39c09e35364cf480eca6d`. Its parsed observer contract passed with
both immutable references matching, one read-only job and no inherited secrets.
The shared provider adds bounded query-size recovery while retaining complete
pagination and the existing request, time and byte limits. Fresh hosted checks
on this resulting PR head and receiving-branch delivery remain required.
