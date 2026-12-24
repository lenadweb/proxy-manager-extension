import {
    ACTION_ICON_SIZES,
    ActionIconSize,
    getIconKey,
    loadActionIcons,
    RenderedActionIcon,
} from 'src/shared/actionIcons';
import { ProxyProfile } from 'src/shared/types';
import { ConnectionStatus } from 'src/shared/connection';
import { CONNECTION_LABELS } from 'src/shared/connectionLabels';
import { t } from 'src/shared/i18n';

const DEFAULT_ICON_PATHS: Record<ActionIconSize, string> = {
    16: 'icons/16.png',
    32: 'icons/32.png',
};
const BADGE_TEXTS: Record<ConnectionStatus, string> = {
    [ConnectionStatus.Disconnected]: '',
    [ConnectionStatus.Connecting]: '…',
    [ConnectionStatus.Connected]: 'ON',
    [ConnectionStatus.Unreachable]: '…',
    // Only problems that need the user get an alert badge.
    [ConnectionStatus.AuthFailed]: '!',
    [ConnectionStatus.Conflict]: '!',
};
const BADGE_BACKGROUND = '#2563EB';
const BADGE_ALERT_BACKGROUND = '#DC2626';
const BADGE_TEXT_COLOR = '#FFFFFF';

const decodeImage = async (
    dataUrl: string,
    size: ActionIconSize
): Promise<ImageData> => {
    const blob = await (await fetch(dataUrl)).blob();
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(size, size);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D context is unavailable');

    context.drawImage(bitmap, 0, 0, size, size);
    return context.getImageData(0, 0, size, size);
};

const toImageData = async (
    rendered: RenderedActionIcon
): Promise<Record<ActionIconSize, ImageData>> =>
    Object.fromEntries(
        await Promise.all(
            ACTION_ICON_SIZES.map(async (size) => [
                size,
                await decodeImage(rendered[size], size),
            ])
        )
    ) as Record<ActionIconSize, ImageData>;

const findRenderedIcon = async (
    proxy: ProxyProfile | null
): Promise<RenderedActionIcon | null> => {
    if (!proxy?.icon) return null;

    const cache = await loadActionIcons();
    return cache[getIconKey(proxy.icon)] ?? null;
};

const setBadge = async (text: string): Promise<void> => {
    await chrome.action.setBadgeBackgroundColor({
        color: text === '!' ? BADGE_ALERT_BACKGROUND : BADGE_BACKGROUND,
    });
    await chrome.action.setBadgeTextColor({ color: BADGE_TEXT_COLOR });
    await chrome.action.setBadgeText({ text });
};

export const updateActionIcon = async (
    proxy: ProxyProfile | null,
    connectionStatus: ConnectionStatus
): Promise<void> => {
    const status = proxy ? connectionStatus : ConnectionStatus.Disconnected;
    const badge = BADGE_TEXTS[status];
    await chrome.action.setTitle({
        title: `${t('proxy_manager')}: ${t(CONNECTION_LABELS[status])}`,
    });
    const rendered = await findRenderedIcon(proxy);

    if (rendered) {
        await chrome.action.setIcon({ imageData: await toImageData(rendered) });
        await setBadge(badge);
        return;
    }

    await chrome.action.setIcon({ path: DEFAULT_ICON_PATHS });
    await setBadge(badge);
};
