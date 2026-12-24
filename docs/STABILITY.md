# Proxy Manager stability audit

Date: November 5, 2026. The application source code and the built extension were tested in a separate Chromium profile. No user browser profiles or real credentials were used.

## Root causes found

| Problem                  | Previous behavior                                                                                      | Fix                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| False connection         | The `isEnabled` toggle was also treated as confirmation of the connection                              | A separate observed state; success only after the route is verified and a valid exit IP is returned              |
| Extension conflict       | `settings.set()` and the storage write did not confirm who controls the settings                       | Check `levelOfControl` and the actual configuration before and after the network request; settings change events |
| Control returned         | When a competing extension released control, the old settings came back unverified                     | Re-check even when the returned configuration matches                                                            |
| MV3 worker shutdown      | Initialization ran only on startup/install                                                             | Initialize on every worker start; restore the periodic alarm                                                     |
| Lost availability        | There was no ongoing check after enabling                                                              | Check once a minute and after startup; retry failures after 2, 5, 10 and 20 s; proxy errors start a check        |
| Races                    | A stale response could belong to a profile that had already changed                                    | A single operation queue, check cancellation, revision and a SHA-256 fingerprint of the route parameters         |
| Wrong password           | After the second challenge the attempt was removed from the Set: a third one could resend the password | Limit per requestId and proxy address, cancel the repeated challenge, clean up once the request completes        |
| Temporary test           | A test PAC could remain after a worker crash                                                           | A journal written before changing settings; restore the original configuration or clear our own setting          |
| Test route hijacking     | It was not checked whether control was kept after set and after the response                           | The owner and the exact PAC are checked; `mandatory: true`; no DIRECT fallback for the candidate                 |
| Bypass                   | The PAC understood only hostname wildcards; schemes, ports and CIDR were lost                          | Supported rules are compiled into the PAC; an unsupported route is rejected                                      |
| Invalid service response | The regular expression accepted `face`, `1.2.3`, `999.999.999.999` as an IP                            | Strict IPv4 and IPv6 validation, country check; redirects are not accepted                                       |
| Stale popup              | Asynchronous reads could complete out of order                                                         | Subscribe before the first read, drop stale responses and release subscriptions                                  |

## Open-source solutions studied

This is a comparison of architectures and source code, not proof that other products never fail. Their source code and dependencies were not included in the application.

| Solution                                                    | What was checked                                                                                             | Principle applied                                                                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| [ZeroOmega](https://github.com/zero-peak/ZeroOmega)         | Chromium settings implementation and auth handler, snapshot `c367db220e2a3af1c65e5afffa4cf42c949f2908`       | Native fixed settings for the persistent route; watching for changes; mandatory PAC for tests; per-request auth attempt tracking |
| [FoxyProxy](https://github.com/foxyproxy/browser-extension) | `src/content/proxy.js`, `src/content/authentication.js`, snapshot `fc4b878a71acc8fb1a03443c9107e5b6cbce7959` | Checking the right to control settings; separating fixed/PAC; stopping repeated authentication via cancel                        |

Primary sources:

- [ZeroOmega: proxy settings](https://github.com/zero-peak/ZeroOmega/blob/c367db220e2a3af1c65e5afffa4cf42c949f2908/omega-target-chromium-extension/src/module/proxy/proxy_impl_settings.coffee).
- [ZeroOmega: authentication](https://github.com/zero-peak/ZeroOmega/blob/c367db220e2a3af1c65e5afffa4cf42c949f2908/omega-target-chromium-extension/src/module/proxy/proxy_auth.coffee).
- [FoxyProxy: routing](https://github.com/foxyproxy/browser-extension/blob/fc4b878a71acc8fb1a03443c9107e5b6cbce7959/src/content/proxy.js).
- [FoxyProxy: authentication](https://github.com/foxyproxy/browser-extension/blob/fc4b878a71acc8fb1a03443c9107e5b6cbce7959/src/content/authentication.js).
- [Chrome proxy API](https://developer.chrome.com/docs/extensions/reference/api/proxy), [extension precedence](https://www.chromium.org/developers/design-documents/preferences/), [management](https://developer.chrome.com/docs/extensions/reference/api/management), [alarms](https://developer.chrome.com/docs/extensions/reference/api/alarms).

## Connection contract

`isEnabled` is the user's intent to use the selected profile. It is kept when the server is unavailable so the same route can recover. On its own it does not mean "connected".

`chrome.storage.session.connection` is the confirmed result: `disconnected`, `connecting`, `connected`, `unreachable`, `auth_failed` or `conflict`, plus the check time and the number of failed checks in a row. The fingerprint covers the address, protocol, credentials and bypass, but is stored as SHA-256; the password is never written to diagnostics. The name and icon do not change the route.

A green status requires a matching profile, Chrome control and network confirmation. The popup stops treating a result as fresh after 150 seconds, even if the worker is not running. Periodic checks do not rewrite a configuration that is already applied. Switching profiles or turning the proxy off cancels the current check; a failed result never enables another profile automatically.

Any HTTPS response from a check service proves the route, including a rate limit or a 403. An HTTPS page that started and finished on the current route proves it too, so a provider that blocks the check services is still recognized. Bypassed, cached, local and literal-IP addresses do not count.

One failed check does not change a connected status: it takes four in a row, with retries after 2, 5, 10 and 20 seconds and then every minute. Errors in ordinary traffic are often about a single site, so they only start a check, at most once in 10 seconds. The user sees no messages about these retries; the proxy card shows "No connection, retrying…" while the proxy is really unavailable. Only a wrong password and a control conflict get an alert badge, because retries cannot fix them.

After an error the proxy is not replaced with a direct connection. Explicit bypass rules keep working. The toggle shows the selected mode, while the connection dot and ON show only a confirmed connection.

## Handing over control

Chrome gives priority to the most recently installed extension; organization policy has even higher priority. Calling `settings.set()` again does not get around this.

The resolve-conflict button requests the optional `management` permission. Enabled extensions with the `proxy` permission are listed, because the API does not report the exact owner ID. The user chooses which one to disable. The worker re-checks the current conflict, the permission, the ID, enabled/proxy and `mayDisable`, and then disables only the selected extension. When the conflict goes away, the selected enabled profile is checked again.

Extensions disabled this way stay disabled; they can be re-enabled in `chrome://extensions`. The application never changes administrator policy.

## Limits of the checks

- A candidate is tested through a temporary mandatory PAC that covers only four diagnostic hosts. All other traffic keeps the supported original direct/fixed route, including bypass.
- System/WPAD, remote or arbitrary PAC, several different proxy rules and some complex bypass rules cannot be reproduced exactly inside such a PAC. A standalone test is then rejected without changing settings. Saving does not depend on the test: checking an active fixed route does not use a temporary PAC.
- The active check excludes diagnostic addresses that fall under bypass. If all addresses are excluded, only a page loaded through the proxy confirms the state.
- Checks rely on external IP services; if a provider blocks all of them, the status can return to "retrying" between page loads even though sites work. Success with one service does not guarantee that every site is reachable.
- Alarms can be delayed during sleep or under load; this is not a continuous network monitor. Zero failure detection time cannot be promised.
- The regular scope is checked. Incognito settings set separately by another extension are not confirmed by this status. This is a Chrome extension, not a system VPN, and it does not intercept UDP/WebRTC or traffic from other applications.
- The HTTP proxy credentials cache is managed by Chrome; the extension does not delete user passwords or clear global browser data.
- The user's real servers and their other extensions need to be checked after an update.

## Build verification

```sh
npm ci
npm run typecheck
npm run lint
npx prettier --check .
npm run build
```

Artifacts: `dist/` and `release/build-chrome-1.0.3.zip`. The version was not bumped
and nothing was published. To use a local build, reload the extension in
`chrome://extensions`; for a fresh install, choose Load unpacked and select the
`dist` folder.
