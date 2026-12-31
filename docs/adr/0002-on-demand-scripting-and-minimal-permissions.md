# ADR-0002: On-Demand Unlisted Content Script Injection and Minimal Permissions

- **Status:** Accepted (2026-12-24)
- **Date:** 2026-12-24

## Context

JobFit needs to read job descriptions and scan/fill forms across arbitrary company career sites, yet requesting permanent `<all_urls>` host permissions or registering static content scripts on every webpage increases security surface area, slows Chrome Web Store review, and undermines user trust.

## Decision

1. Declare only minimal initial permissions in Manifest V3: `storage`, `activeTab`, `scripting`, `sidePanel`, `alarms`. Declare **zero** permanent `host_permissions`.
2. Build the page interaction script as a WXT unlisted script (`entrypoints/page-agent.ts` → `/page-agent.js`) and inject it strictly on demand via `chrome.scripting.executeScript` when the user invokes analysis or autofill on the active tab.
3. Handle `activeTab` expiration across cross-origin navigations in an already-open Side Panel via an explicit `PERMISSION_REQUIRED` state offering either toolbar-icon/shortcut re-invocation or a one-click per-origin `chrome.permissions.request` prompt. Introduce `optional_host_permissions` only for explicitly user-approved origins and AI endpoints.

## Consequences

- **Positive:** Smallest possible permission footprint; zero code runs on non-job pages; cleaner Chrome Web Store privacy compliance; content script never needs direct storage access.
- **Negative / Tradeoffs:** Users must click the extension (or grant optional host permission for specific sites) to analyze a page; restricted pages (`chrome://`, Chrome Web Store) cannot be scripted and fall back to manual paste in the Side Panel.
