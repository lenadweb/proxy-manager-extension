import { ConnectionStatus } from './connection';
import { I18nKey } from './i18n';

export const CONNECTION_LABELS: Record<ConnectionStatus, I18nKey> = {
    [ConnectionStatus.Disconnected]: 'connection_off',
    [ConnectionStatus.Connecting]: 'connection_connecting',
    [ConnectionStatus.Connected]: 'connection_on',
    [ConnectionStatus.Unreachable]: 'connection_retrying',
    [ConnectionStatus.AuthFailed]: 'auth_failed',
    [ConnectionStatus.Conflict]: 'connection_conflict',
};
