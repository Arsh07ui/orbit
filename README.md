# Orbit — Random Stranger Chat MVP

A text-only random chat prototype built with React, Vite, Express, and Socket.IO.

## Features
- Random global one-to-one text matching: the next available person is paired with you.
- Automatic continent detection using the visitor's public IP address.
- Only the continent label (for example, Asia) is returned by the IP lookup request and can be shown to the chat partner.
- A show/hide switch lets each user hide their continent completely.
- Country, city, coordinates, and raw IP are not sent to the chat server or shown in the chat UI.
- Next, leave, and block controls.
- Basic message length and rate limits.
- Messages exist in memory only and are not persisted.

## How continent detection works
The browser requests `https://ipwho.is/?fields=success,continent`. The provider receives the visitor's public IP address and returns only the success status and continent field. The app uses the continent field, such as `Asia`; it does not display or send country/city data to the chat server. IP geolocation is approximate and can be affected by VPNs, mobile carriers, proxies, or network routing. If detection fails, the chat still works but the stranger's continent is hidden.

The provider documents a free endpoint limit of 1,000 requests per day; the limit and terms can change. Review the provider's current terms before a public/commercial launch: https://ipwho.is/documentation

## Run locally

Requirements: Node.js 18 or newer.

```bash
npm install
npm run dev
```

Open the Vite URL printed in the terminal (usually http://localhost:5173). Open it in two separate browser windows to test matching. Both windows represent two different chat users, even when they are on the same device.

## Production build

```bash
npm run build
npm start
```

The Express server serves the built frontend and Socket.IO from the same origin. Set `PORT` if your hosting provider requires a different port.

## Important before public launch

This is a prototype, not a fully moderated public service. Add reporting/moderation, abuse prevention, age-appropriate safeguards, deployment rate limits, HTTPS, and a clear privacy/terms page before opening it to the public. The matching queue is in-memory, so use a shared queue (such as Redis) before running multiple server instances. The IP lookup provider processes visitor IP addresses, so disclose that clearly in your privacy notice.

## Windows App Control / Rollup native binary workaround

This package routes Vite's Rollup dependency to the platform-independent WebAssembly build (`@rollup/wasm-node`). It avoids loading Rollup's Windows `.node` native module, which some Windows Application Control policies block. The WebAssembly build may be slower than the native build.

After extracting, install dependencies on the Windows machine:

```powershell
Remove-Item node_modules -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item package-lock.json -Force -ErrorAction SilentlyContinue
npm install
npm run dev
```

Do not use `npm audit fix --force` as a workaround for this issue. The npm audit findings are separate and should be reviewed independently. If Windows also blocks another executable, use an approved development environment or ask the device administrator to review the relevant Application Control event; do not disable the security policy.
