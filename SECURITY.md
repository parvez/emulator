# Security

## Reporting a problem

If you find a security problem in emulator.sh, please report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Please don't open a public issue for it.

Include what you found and how to reproduce it. You'll get a reply as soon as possible.

## What the site does

- It is a static site: no server code, no accounts and no storage. Files people drop or type stay in their browser tab; nothing is uploaded.
- Programs run inside an interpreter written in JavaScript. They can only see the files that were dropped with them, and they can't reach the network.
- A strict Content Security Policy (in `vercel.json`) lets the page load only its own scripts, styles and font, and stops other sites from framing it.

## Supported versions

Fixes go into `main`, which is what the live site runs.
