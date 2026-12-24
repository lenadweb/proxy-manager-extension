import {
    CONNECTION_KEY,
    ConnectionState,
    EMPTY_CONNECTION,
    getRoutingFingerprint,
} from 'src/shared/connection';
import { getAppliedProxy } from 'src/shared/proxy';
import { loadState } from 'src/shared/storage';
import { updateActionIcon } from './actionIcon';

let revision = 0;
let appliedRevision: number | null = null;
let pending: AbortController | null = null;

export const getRevision = (): number => revision;

export const markRouteApplied = (): void => {
    appliedRevision = revision;
};

// Null while Chrome may still be using a previous route.
export const getAppliedRevision = (): number | null =>
    appliedRevision === revision ? revision : null;

export const invalidateConnection = (): void => {
    revision++;
    pending?.abort();
};

export const beginProbe = (): AbortController => {
    pending?.abort();
    pending = new AbortController();
    return pending;
};

export const publishConnection = async (
    patch: Partial<ConnectionState>,
    expectedRevision = revision
): Promise<void> => {
    if (expectedRevision !== revision) return;
    const proxy = getAppliedProxy(await loadState());
    const connection = {
        ...EMPTY_CONNECTION,
        ...patch,
        proxyId: proxy?.id ?? null,
        fingerprint: proxy ? await getRoutingFingerprint(proxy) : null,
    };
    if (expectedRevision !== revision) return;
    await chrome.storage.session.set({ [CONNECTION_KEY]: connection });
    if (expectedRevision !== revision) return;
    // A toolbar drawing problem must never look like a proxy problem.
    await updateActionIcon(proxy, connection.status).catch(console.error);
};
