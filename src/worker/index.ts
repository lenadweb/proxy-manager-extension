import { registerProxySync } from './applyProxy';
import { registerProxyAuth } from './proxyAuth';
import { registerProxyTester } from './proxyTester';
import { registerProxyExtensionControl } from './proxyExtensions';
import { registerTrafficMonitor } from './traffic';

registerProxyAuth();
registerTrafficMonitor();
registerProxyTester();
registerProxyExtensionControl();
registerProxySync();
