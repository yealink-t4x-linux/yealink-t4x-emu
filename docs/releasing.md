# Releasing

The emulator is published as a container on ghcr.io, by [.github/workflows/build.yml](../.github/workflows/build.yml), with the same two channels as the firmware ([its releasing.md](https://github.com/yealink-t4x-linux/yealink-t4x-linux/blob/main/docs/releasing.md)).

| Tag | What it is | Published by |
|---|---|---|
| `testing`, `sha-COMMIT` | the newest build of `main` | every push to `main` that changes more than docs, a run started by hand on `main`, and a daily run |
| `vX.Y.Z`, `X.Y.Z`, `X.Y`, `stable`, `latest` | a release | pushing a `v*` tag |

Every image is for linux/amd64 and linux/arm64 and has one firmware image built in, downloaded from the firmware's releases for that platform: `testing` has the firmware's `system-latest` (its testing build) at the time it was made, and a release has the firmware release named in [FIRMWARE_RELEASE](../FIRMWARE_RELEASE). The daily run keeps `testing` up to date with the firmware without a commit here. Run it with:

```
docker run --init --tmpfs /run/t48-emu -p 127.0.0.1:8048:8048 -p 127.0.0.1:8049:80 \
    -v "$PWD/state:/var/lib/t48-emu" ghcr.io/yealink-t4x-linux/yealink-t4x-emu:stable
```

## Every run

Builds the container, starts it and runs [tests/e2e.mjs](../tests/e2e.mjs) against it: the bridge's refusal of other sites, both models' screens, keys, touch, handset and sound, the HTTP API, the profile tools, and a SIP call to a far end in the container ([tests/far-end.sh](../tests/far-end.sh)) whose tone must reach the page. The pictures of each model's screen and the logs are the run's artifact `e2e`. Pull requests and runs on other branches stop there and publish nothing.

**Docs don't build.** A push or pull request that changes only Markdown, `docs/`, `LICENSE`, `.env.example` or `.gitignore` starts no run. Tags always run. If `main` is ever protected with this workflow as a required check, a docs-only pull request would wait for it for ever: make the check apply only when it runs, or drop `paths-ignore` from `pull_request`.

## A testing release

Merge to `main`. To publish again without a commit, for instance after a firmware change: `gh workflow run build.yml --ref main`.

## A stable release

1. Pick a commit on `main` whose run passed and whose `testing` image you have used. [FIRMWARE_RELEASE](../FIRMWARE_RELEASE) names the firmware release to build in: a stable firmware release whose emulator level this emulator boots.
2. Tag it by its full SHA and push the tag:

   ```
   git tag -a v0.2.0 <full-sha> -m v0.2.0
   git push origin v0.2.0
   ```

   Versions are `vMAJOR.MINOR.PATCH`. CI tests the tag, publishes the image for both platforms and makes the GitHub release, with how to run it and the commits since the last one.
3. Edit the release's notes if there is more to say: `gh release edit v0.2.0 --notes-file notes.md`.

## The first time

The package is created by the first publish, private to the repository's owner. To let others pull it: the package's settings on GitHub, Change visibility, Public. `GITHUB_TOKEN` needs nothing more: the workflow asks for `packages: write` itself.
