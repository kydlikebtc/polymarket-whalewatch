# Releasing

A release is a version tag, a GitHub release with notes, and a container image for amd64 and arm64 on
`ghcr.io/kydlikebtc/polymarket-whalewatch`. One workflow makes all three:
[`.github/workflows/release.yml`](../.github/workflows/release.yml).

## Steps

1. Raise `version` in `package.json` (`npm version 1.1.0 --no-git-tag-version` also updates the lockfile).
2. Give the version a section in `CHANGELOG.md`, headed `## 1.1.0 (2027-01-15)`. Its body becomes the release notes.
3. Merge to `main` with green checks.
4. On GitHub: **Actions → Release → Run workflow**, branch `main`.

The workflow stops when the tag already exists, when `CHANGELOG.md` has no section for the version, or when the image
does not start and serve the demo. A version is published once; to correct one, release the next patch version.

The image gets four tags: `1.1.0`, `1.1`, `1` and `latest`.

## Once, after the first release

GitHub creates a container package as private, whatever the repository is. Open the package from the repository's
**Packages** list, then **Package settings → Change visibility → Public**. GitHub does not allow changing it back.

## Which number to raise

- **Major**: an existing deployment has to do something by hand, or an API response loses or renames a field.
- **Minor**: new pages, endpoints or fields.
- **Patch**: fixes only.

The database migrates itself forward on start and is never migrated back, so note in the changelog when the previous
version can no longer open it.

The npm package in [`mcp/`](../mcp) has its own version and is published separately.
