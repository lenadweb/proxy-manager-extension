import { isProxyLocked } from 'src/shared/proxyControl';
import {
    failedTest,
    isTestProxyMessage,
    ProxyTestFailure,
    ProxyTestResult,
} from 'src/shared/proxyTest';
import { ProxyControl, ProxyProfile } from 'src/shared/types';
import { scheduleProxySync } from './applyProxy';
import { UnsupportedRoutingError } from './bypass';
import { beginProbe, invalidateConnection } from './connectionState';
import { buildTestPacScript } from './pacScript';
import { testRoute } from './probe';
import { runExclusive } from './taskQueue';
import { isProbeUrl, TEST_HOSTS } from './testEndpoints';
import { recoverInterruptedTest, rememberTest } from './testRecovery';
import {
    endTestSession,
    recordTestError,
    startTestSession,
} from './testSession';

const readSettings = () => chrome.proxy.settings.get({ incognito: false });

const isTestRouteActive = async (
    temporary: chrome.proxy.ProxyConfig
): Promise<boolean> => {
    const { levelOfControl, value } = await readSettings();
    return (
        levelOfControl === ProxyControl.ControlledByThisExtension &&
        value.pacScript?.data === temporary.pacScript?.data
    );
};

const buildTestConfig = (
    proxy: ProxyProfile,
    original: chrome.proxy.ProxyConfig
): chrome.proxy.ProxyConfig | null => {
    try {
        return {
            mode: 'pac_script',
            pacScript: {
                mandatory: true,
                data: buildTestPacScript(proxy, original, TEST_HOSTS),
            },
        };
    } catch (error) {
        if (error instanceof UnsupportedRoutingError) return null;
        throw error;
    }
};

const runTest = async (
    temporary: chrome.proxy.ProxyConfig
): Promise<ProxyTestResult> => {
    const { signal } = beginProbe();
    await chrome.proxy.settings.set({ value: temporary, scope: 'regular' });
    if (!(await isTestRouteActive(temporary)))
        return failedTest(ProxyTestFailure.SettingsLocked);

    const result = await testRoute(signal);
    return (await isTestRouteActive(temporary))
        ? result
        : failedTest(ProxyTestFailure.SettingsLocked);
};

export const testProxy = (proxy: ProxyProfile): Promise<ProxyTestResult> => {
    // The user is waiting: do not queue behind a background check.
    invalidateConnection();
    return runExclusive(async () => {
        // A previous test that could not restore the route must do it first.
        await recoverInterruptedTest();
        const original = await readSettings();
        const control = original.levelOfControl as ProxyControl;
        if (isProxyLocked(control))
            return failedTest(ProxyTestFailure.SettingsLocked);

        const temporary = buildTestConfig(proxy, original.value);
        if (!temporary) return failedTest(ProxyTestFailure.UnsupportedRouting);

        // Persist before modifying routing, so a killed MV3 worker or browser
        // restart cannot strand the browser on a diagnostic PAC script.
        await rememberTest({
            original: original.value,
            owned: control === ProxyControl.ControlledByThisExtension,
            temporary,
        });
        startTestSession(proxy);
        try {
            return await runTest(temporary);
        } finally {
            // On failure the journal stays and the sync below retries it.
            await recoverInterruptedTest().catch(console.error);
            endTestSession();
        }
    }).finally(() => scheduleProxySync(true));
};

export const registerProxyTester = (): void => {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (sender.id !== chrome.runtime.id || !isTestProxyMessage(message))
            return false;
        testProxy(message.proxy)
            .then(sendResponse)
            .catch((error) => {
                console.error('Proxy test failed', error);
                sendResponse(failedTest(ProxyTestFailure.Network));
            });
        return true;
    });
    chrome.webRequest.onErrorOccurred.addListener(
        ({ error, url }) => {
            if (isProbeUrl(url) && error !== 'net::ERR_ABORTED')
                recordTestError(error);
        },
        { urls: TEST_HOSTS.map((host) => `https://${host}/*`) }
    );
};
