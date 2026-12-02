# Changelog

What changed in each release. Updating: run the installer again (see the README).

## Unreleased

- Security: the app sends basic security headers itself (no framing, no MIME sniffing, same-origin referrer), so the one-command install has them too. Keys named `__proto__`, `constructor` or `prototype` in a provider's channel list (or the iptv-org index) are ignored (stream-json advisory GHSA-mjw6-4jj6-33hc).
- README: how the Xtream protocol works and what it means for passwords (a TV can see the provider's login in the redirect; passwords travel in URLs), and a new "How it's built and tested" section.

## 0.5.0 (2026-12-02)

- Moving a TV to another playlist keeps its favourites: channels that clearly match by name keep the channel numbers (ids) the TV's app already knew, for that TV only. Other TVs are not affected. The move's message says how many channels carried over.

## 0.4.0 (2026-12-02)

- Admin → Settings → Updates: a "Check for updates" button, and an optional monthly check (off by default). When a newer version is known, Home shows a note and Settings shows the command that updates. Nothing is installed automatically, and GitHub is only asked when you click or turn on the monthly check.

## 0.3.0 (2026-12-02)

- New logo: a house with a TV in it. In the menu bar, on the sign-in and setup pages, as the browser-tab icon and on tvtender.app; all formats are in `brand/`.

## 0.2.0 (2026-12-02)

- Admin → Settings → About shows the version (with a link to its release notes) and the build.
- Monthly dependency updates (Dependabot) and current versions of the GitHub Actions used to build and test.
- Built-in HTTPS and home-network proxy: Caddy 2.11 (was 2.8).

## 0.1.0 (2026-12-01)

First public release.

- People, their playlists (Xtream Codes or M3U) and their players, one login per TV, managed from one admin site.
- Category picker, own channel list per player, stable channel ids across provider renumbering.
- Guide (EPG): provider guide plus free public feeds, automatic matching (ids, names, call signs, local
  stations, regional sports networks), a review page and manual matches.
- Backup server addresses with automatic failover, plain-language status, hourly account checks, admin alerts
  and player activity.
- Fallback channel logos and team logos, hotlinked.
- One-command install with a first-run setup code, plain http on the home network or built-in HTTPS, nightly
  backup script, images for amd64 and arm64.
