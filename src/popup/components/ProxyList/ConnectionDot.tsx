import { FC } from 'react';
import cn from 'classnames';
import { ConnectionStatus } from 'src/shared/connection';

type Props = {
    status: ConnectionStatus;
};

const DOT_CLASSES: Record<ConnectionStatus, string> = {
    [ConnectionStatus.Disconnected]: 'bg-black-500',
    [ConnectionStatus.Connecting]: 'animate-pulse bg-black-200',
    [ConnectionStatus.Connected]: 'bg-blue-light',
    [ConnectionStatus.Unreachable]: 'animate-pulse bg-black-200',
    [ConnectionStatus.AuthFailed]: 'bg-danger',
    [ConnectionStatus.Conflict]: 'bg-danger',
};

const ConnectionDot: FC<Props> = ({ status }) => (
    <span aria-hidden className="relative flex size-1.5 shrink-0">
        {status === ConnectionStatus.Connected && (
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-blue-light opacity-75" />
        )}
        <span
            className={cn(
                'relative inline-flex size-1.5 rounded-full',
                DOT_CLASSES[status]
            )}
        />
    </span>
);

export default ConnectionDot;
