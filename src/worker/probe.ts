import {
    failedTest,
    PassedProxyTest,
    ProxyTestFailure,
    ProxyTestResult,
    ProxyTestStatus,
} from 'src/shared/proxyTest';
import {
    PROBE_PARAM,
    PROXY_AUTH_REQUIRED,
    TestEndpoint,
    TEST_ENDPOINTS,
} from './testEndpoints';
import { getTestSession } from './testSession';

const PROBE_TIMEOUT_MS = 10_000;
const TEST_RETRY_DELAY_MS = 1_000;

export enum RouteCheck {
    Reachable = 'reachable',
    AuthRejected = 'auth_rejected',
    Unreachable = 'unreachable',
}

// Probes never overlap: the task queue runs one at a time.
let isAuthRejected = false;

export const recordProbeAuthRejected = (): void => {
    isAuthRejected = true;
};

const request = (
    { host, path }: TestEndpoint,
    signal: AbortSignal
): Promise<Response> => {
    const separator = path.includes('?') ? '&' : '?';
    return fetch(
        `https://${host}${path}${separator}${PROBE_PARAM}=${crypto.randomUUID()}`,
        {
            cache: 'no-store',
            credentials: 'omit',
            redirect: 'manual',
            signal,
        }
    );
};

// Resolves with the first endpoint that succeeds and cancels the others.
const raceEndpoints = async <T>(
    endpoints: TestEndpoint[],
    check: (endpoint: TestEndpoint, signal: AbortSignal) => Promise<T>,
    signal: AbortSignal
): Promise<T> => {
    isAuthRejected = false;
    const finished = new AbortController();
    const combined = AbortSignal.any([
        signal,
        finished.signal,
        AbortSignal.timeout(PROBE_TIMEOUT_MS),
    ]);
    try {
        return await Promise.any(
            endpoints.map((endpoint) => check(endpoint, combined))
        );
    } finally {
        finished.abort();
    }
};

// Any answer from the site proves that the route works, even a rate limit or a
// 403. A 407 comes from the proxy itself.
const checkReachable = async (
    endpoint: TestEndpoint,
    signal: AbortSignal
): Promise<RouteCheck> => {
    const response = await request(endpoint, signal);
    if (response.status >= 500 || response.status === PROXY_AUTH_REQUIRED)
        throw new Error(`HTTP ${response.status}`);
    return RouteCheck.Reachable;
};

export const checkRoute = async (
    signal: AbortSignal,
    endpoints: TestEndpoint[]
): Promise<RouteCheck> => {
    try {
        return await raceEndpoints(endpoints, checkReachable, signal);
    } catch {
        return isAuthRejected
            ? RouteCheck.AuthRejected
            : RouteCheck.Unreachable;
    }
};

const readExitInfo = async (
    endpoint: TestEndpoint,
    signal: AbortSignal
): Promise<PassedProxyTest> => {
    const startedAt = performance.now();
    const response = await request(endpoint, signal);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const exitInfo = endpoint.parse(await response.text());
    if (!exitInfo) throw new Error('Invalid exit-IP response');
    return {
        status: ProxyTestStatus.Passed,
        ...exitInfo,
        latencyMs: Math.round(performance.now() - startedAt),
    };
};

const testOnce = async (signal: AbortSignal): Promise<ProxyTestResult> => {
    const startedAt = performance.now();
    try {
        return await raceEndpoints(TEST_ENDPOINTS, readExitInfo, signal);
    } catch {
        if (signal.aborted) return failedTest(ProxyTestFailure.Cancelled);
        if (isAuthRejected) return failedTest(ProxyTestFailure.AuthRejected);
        return performance.now() - startedAt >= PROBE_TIMEOUT_MS
            ? failedTest(ProxyTestFailure.Timeout)
            : failedTest(
                  ProxyTestFailure.Network,
                  getTestSession()?.errorCode ?? null
              );
    }
};

// A dropped connection is retried once before it is reported to the user.
export const testRoute = async (
    signal: AbortSignal
): Promise<ProxyTestResult> => {
    const result = await testOnce(signal);
    const isRetryable =
        result.status === ProxyTestStatus.Failed &&
        result.failure === ProxyTestFailure.Network;
    if (!isRetryable) return result;

    await new Promise((resolve) => setTimeout(resolve, TEST_RETRY_DELAY_MS));
    return testOnce(signal);
};
