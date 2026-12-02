# Security

## Reporting a problem

Please **don't** open a public issue for a security problem. Report it privately on GitHub instead:
the repository's **Security** tab → **Report a vulnerability**. Only the maintainers can see it.

Include what you found, how to reproduce it, and which version you run (Admin → Settings → About this
server shows it). Don't include real provider addresses, playlist links or logins; made-up ones show the problem just
as well.

You'll get a reply within a week. Fixes go into a new release, and the advisory is published once people have
had a chance to update. Credit is given in the advisory unless you'd rather not be named.

## Supported versions

Only the latest release gets security fixes. Updating is running the installer again (see the README).

## What's in scope

Anything that lets someone who isn't an admin read or change what they shouldn't: signing in without the
password, a player login reaching another person's channels, reading stored provider logins, getting around
the rate limits, cross-site scripting or request forgery in the admin site, and so on.

Out of scope: problems that need an admin account already (admins are trusted with everything), problems in
providers' own servers, and plain-http setups being readable on the network (use HTTPS for anything that
leaves your home).
