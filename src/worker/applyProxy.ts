import { onActionIconsChange } from 'src/shared/actionIcons';
import {
    ConnectionStatus,
    getRoutingFingerprint,
    isConnectionFresh,
    loadConnection,
} from 'src/shared/connection';
import {
    buildProxyConfig,
    getAppliedProxy,
    matchesProxyConfig,
} from 'src/shared/proxy';
import { isProxyLocked } from 'src/shared/proxyControl';
import { MessageType } from 'src/shared/proxyTest';
import { loadState, onStateChange } from 'src/shared/storage';
import { ProxyControl, ProxyProfile, ProxyState } from 'src/shared/types';
import { updateActionIcon } from './actionIcon';
import { mayBypassProbe } from './bypass';
import {
    beginProbe,
    getRevision,
    invalidateConnection,
    markRouteApplied,
    publishConnection,
} from './connectionState';
import { checkRoute, RouteCheck } from './probe';
import { runExclusive } from './taskQueue';
import { TEST_ENDPOINTS } from './testEndpoints';
import { recoverInterruptedTest } from './testRecovery';
import { getTestSession } from './testSession';

const HEALTH_ALARM = 'proxy-health';
// Quick retries after a failure. The one-minute alarm continues after them.
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000];
// A working connection survives this many failed checks in a row minus one.
const FAILURES_BEFORE_DISCONNECT = 4;
// One event often asks for a check twice, e.g. an alarm that also starts the
// worker. Right after a failure the second check would only be counted twice.
const MIN_CHECK_GAP_MS = 1_000;
const NETWORK_SETTLE_MS = 1_500;
const KEYS_AFFECTING_PROXY: (keyof ProxyState)[] = [
    'proxies',
    'activeId',
    'isEnabled',
];
// Statuses that a repeated check updates in place, without going through
// "connecting" again.
const SETTLED_STATUSES = [
    ConnectionStatus.Connecting,
    ConnectionStatus.Connected,
    ConnectionStatus.Unreachable,
    ConnectionStatus.AuthFailed,
];

let retryTimer: ReturnType<typeof setTimeout> | undefined;
let lastFailure = { revision: -1, finishedAt: 0 };

const scheduleRetry = (failures: number): void => {
    clearTimeout(retryTimer);
    const delay = RETRY_DELAYS_MS[failures - 1];
    if (delay === undefined) return;
    retryTimer = setTimeout(() => scheduleProxySync(true), delay);
};

const recordSuccess = (revision: number): Promise<void> => {
    clearTimeout(retryTimer);
    return publishConnection(
        { status: ConnectionStatus.Connected, checkedAt: Date.now() },
        revision
    );
};

const recordFailure = async (
    status: ConnectionStatus,
    revision: number
): Promise<void> => {
    const latest = await loadConnection();
    const failures = latest.failures + 1;
    const isTolerated =
        latest.status === ConnectionStatus.Connected &&
        failures < FAILURES_BEFORE_DISCONNECT;
    if (revision !== getRevision()) return;
    // Repeating a wrong password quickly can get the account blocked.
    if (isTolerated || status !== ConnectionStatus.AuthFailed)
        scheduleRetry(failures);
    else clearTimeout(retryTimer);
    await publishConnection(
        { ...latest, status: isTolerated ? latest.status : status, failures },
        revision
    );
};

const verifyRoute = async (
    proxy: ProxyProfile,
    revision: number
): Promise<void> => {
    const endpoints = TEST_ENDPOINTS.filter(
        ({ host }) => !mayBypassProbe(host, proxy.bypassList)
    );
    const isRepeated =
        lastFailure.revision === revision &&
        Date.now() - lastFailure.finishedAt < MIN_CHECK_GAP_MS;
    if (isRepeated) return;
    // Every check host is bypassed: only real traffic can confirm the route.
    if (!endpoints.length) return;

    const { signal } = beginProbe();
    const result = await checkRoute(signal, endpoints);
    if (signal.aborted || revision !== getRevision()) return;
    if (result === RouteCheck.Reachable) return recordSuccess(revision);

    lastFailure = { revision, finishedAt: Date.now() };
    return recordFailure(
        result === RouteCheck.AuthRejected
            ? ConnectionStatus.AuthFailed
            : ConnectionStatus.Unreachable,
        revision
    );
};

const readSettings = () => chrome.proxy.settings.get({ incognito: false });

// Call inside runExclusive. All config writes and diagnostic sessions share it.
const applyProxy = async (forceCheck: boolean): Promise<void> => {
    const revision = getRevision();
    const proxy = getAppliedProxy(await loadState());
    if (!proxy) {
        // Clear our own stored preference even if currently masked by another
        // extension; it must not unexpectedly reactivate when that one stops.
        clearTimeout(retryTimer);
        await chrome.proxy.settings.clear({ scope: 'regular' });
        await publishConnection(
            { status: ConnectionStatus.Disconnected },
            revision
        );
        return;
    }

    const { levelOfControl, value } = await readSettings();
    if (isProxyLocked(levelOfControl as ProxyControl)) {
        await publishConnection(
            { status: ConnectionStatus.Conflict },
            revision
        );
        return;
    }

    const isOwned = levelOfControl === ProxyControl.ControlledByThisExtension;
    const previous = await loadConnection();
    const isSameRoute =
        isOwned &&
        previous.fingerprint === (await getRoutingFingerprint(proxy)) &&
        SETTLED_STATUSES.includes(previous.status);
    // Never advertise ON on the strength of settings.set() alone.
    if (!isSameRoute) {
        await publishConnection(
            { status: ConnectionStatus.Connecting },
            revision
        );
    }
    if (revision !== getRevision()) return;

    if (!isOwned || !matchesProxyConfig(value, proxy)) {
        await chrome.proxy.settings.set({
            value: buildProxyConfig(proxy),
            scope: 'regular',
        });
        const applied = await readSettings();
        if (applied.levelOfControl !== ProxyControl.ControlledByThisExtension) {
            await publishConnection(
                { status: ConnectionStatus.Conflict },
                revision
            );
            return;
        }
    }
    if (revision !== getRevision()) return;
    markRouteApplied();

    const isVerified =
        isSameRoute &&
        previous.status === ConnectionStatus.Connected &&
        previous.failures === 0 &&
        isConnectionFresh(previous);
    if (isVerified && !forceCheck) {
        await updateActionIcon(proxy, previous.status).catch(console.error);
        return;
    }
    await verifyRoute(proxy, revision);
};

let syncPending = false;
let forcePending = false;
export const scheduleProxySync = (forceCheck = false): void => {
    forcePending ||= forceCheck;
    if (syncPending) return;
    syncPending = true;
    runExclusive(async () => {
        syncPending = false;
        const force = forcePending;
        forcePending = false;
        const revision = getRevision();
        try {
            await recoverInterruptedTest();
            await applyProxy(force);
        } catch (error) {
            console.error('Proxy synchronization failed', error);
            await recordFailure(ConnectionStatus.Unreachable, revision);
        }
    }).catch(console.error);
};

export const confirmRoute = async (revision: number): Promise<void> => {
    const { status, failures } = await loadConnection();
    if (status === ConnectionStatus.Connected && failures === 0) return;
    await recordSuccess(revision);
};

export const registerProxySync = (): void => {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (
            sender.id !== chrome.runtime.id ||
            message?.type !== MessageType.CheckConnection
        )
            return false;
        scheduleProxySync();
        sendResponse({ queued: true });
        return false;
    });
    onStateChange((keys) => {
        if (!keys.some((key) => KEYS_AFFECTING_PROXY.includes(key))) return;
        invalidateConnection();
        scheduleProxySync();
    });
    onActionIconsChange(() => {
        runExclusive(async () => {
            const state = await loadState();
            const connection = await loadConnection();
            await updateActionIcon(getAppliedProxy(state), connection.status);
        }).catch(console.error);
    });

    chrome.proxy.settings.onChange.addListener((details) => {
        if (details.incognitoSpecific) return;
        const control = details.levelOfControl as ProxyControl;
        if (getTestSession()) {
            if (isProxyLocked(control)) invalidateConnection();
            return;
        }
        const handleChange = async () => {
            const proxy = getAppliedProxy(await loadState());
            if (!proxy) return;
            // Our own write is expected and must not cancel its health check
            // or start an endless set/get loop.
            const isExpected =
                control === ProxyControl.ControlledByThisExtension &&
                matchesProxyConfig(details.value, proxy);
            const { status } = await loadConnection();
            if (isExpected && status !== ConnectionStatus.Conflict) return;
            invalidateConnection();
            scheduleProxySync(true);
        };
        handleChange().catch(console.error);
    });

    chrome.alarms.onAlarm.addListener(({ name }) => {
        if (name === HEALTH_ALARM) scheduleProxySync(true);
    });
    const ensureAlarm = async () => {
        if (await chrome.alarms.get(HEALTH_ALARM)) return;
        await chrome.alarms.create(HEALTH_ALARM, { periodInMinutes: 1 });
    };
    // These listeners also make Chrome start the worker with the browser.
    chrome.runtime.onStartup.addListener(() => scheduleProxySync(true));
    chrome.runtime.onInstalled.addListener(() => scheduleProxySync(true));
    self.addEventListener('online', () => {
        setTimeout(() => scheduleProxySync(true), NETWORK_SETTLE_MS);
    });
    // MV3 workers restart all the time; a fresh verified state needs no probe.
    ensureAlarm().catch(console.error);
    scheduleProxySync();
};
