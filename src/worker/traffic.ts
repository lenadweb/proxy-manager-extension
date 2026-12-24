import { ConnectionStatus, loadConnection } from 'src/shared/connection';
import { getAppliedProxy } from 'src/shared/proxy';
import { loadState } from 'src/shared/storage';
import { confirmRoute, scheduleProxySync } from './applyProxy';
import { mayBypassProbe } from './bypass';
import { getAppliedRevision } from './connectionState';
import { isIpAddress, isProbeUrl, PROXY_AUTH_REQUIRED } from './testEndpoints';
import { getTestSession, recordTestError } from './testSession';

const RECHECK_INTERVAL_MS = 10_000;
const PROXY_FAILURE =
    /^net::ERR_(?:PROXY_|SOCKS_|NO_SUPPORTED_PROXIES|TUNNEL_CONNECTION_FAILED)/;

let lastRecheck = 0;

// Errors in ordinary traffic are often about one site, so they never change the
// status themselves. They only make the next background check happen sooner.
export const recheckAfterFailure = async (): Promise<void> => {
    if (getTestSession()) return;
    if (Date.now() - lastRecheck < RECHECK_INTERVAL_MS) return;
    lastRecheck = Date.now();
    const { status, failures } = await loadConnection();
    // Otherwise a retry is already scheduled.
    if (status !== ConnectionStatus.Connected || failures > 0) return;
    scheduleProxySync(true);
};

const isProxiedUrl = (value: string, bypassList: string[]): boolean => {
    const { protocol, hostname, port } = new URL(value);
    return (
        protocol === 'https:' &&
        port === '' &&
        hostname.includes('.') &&
        !hostname.endsWith('.localhost') &&
        !isIpAddress(hostname) &&
        !mayBypassProbe(hostname, bypassList)
    );
};

const PAGES: chrome.webRequest.RequestFilter = {
    urls: ['https://*/*'],
    types: ['main_frame'],
};

// A page that loads through the proxy is the best proof that it works, even if
// the provider blocks every check service.
const registerPageConfirmation = (): void => {
    const startedAt = new Map<string, number | null>();

    chrome.webRequest.onBeforeRequest.addListener(({ requestId }) => {
        startedAt.set(requestId, getAppliedRevision());
        return undefined;
    }, PAGES);
    chrome.webRequest.onErrorOccurred.addListener(({ requestId }) => {
        startedAt.delete(requestId);
    }, PAGES);
    chrome.webRequest.onCompleted.addListener(
        ({ requestId, url, fromCache, ip, statusCode }) => {
            const revision = startedAt.get(requestId) ?? null;
            startedAt.delete(requestId);
            // The whole request must have used the current route.
            if (revision === null || revision !== getAppliedRevision()) return;
            if (fromCache || !ip || statusCode === PROXY_AUTH_REQUIRED) return;
            const confirm = async () => {
                const proxy = getAppliedProxy(await loadState());
                if (!proxy || !isProxiedUrl(url, proxy.bypassList)) return;
                await confirmRoute(revision);
            };
            confirm().catch(console.error);
        },
        PAGES
    );
};

export const registerTrafficMonitor = (): void => {
    chrome.proxy.onProxyError.addListener(({ error }) => {
        recordTestError(error);
        recheckAfterFailure().catch(console.error);
    });
    // onProxyError alone misses ordinary proxy connection/CONNECT failures.
    chrome.webRequest.onErrorOccurred.addListener(
        ({ error, url }) => {
            if (isProbeUrl(url) || !PROXY_FAILURE.test(error)) return;
            recheckAfterFailure().catch(console.error);
        },
        { urls: ['<all_urls>'] }
    );
    registerPageConfirmation();
};
