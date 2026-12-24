import { FC } from 'react';
import { ShieldAlert } from 'lucide-react';
import { t } from 'src/shared/i18n';
import { ProxyControl } from 'src/shared/types';
import ConflictResolver from './ConflictResolver';

type Props = {
    control: ProxyControl | null;
};

// The only notice in the popup: retries cannot take control back, so the user
// has to choose which extension manages the proxy.
const ConflictNotice: FC<Props> = ({ control }) => {
    const isManaged = control === ProxyControl.NotControllable;

    return (
        <div
            role="alert"
            className="mb-5 flex items-start gap-3 rounded-2xl bg-black-700 p-3.5"
        >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-danger/15 text-danger">
                <ShieldAlert aria-hidden className="size-4" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
                <p className="text-[13px] leading-snug text-white-100">
                    {t(
                        isManaged
                            ? 'status_not_controllable'
                            : 'status_controlled_other'
                    )}
                </p>
                {isManaged ? (
                    <p className="mt-0.5 text-[11px] text-black-400">
                        {t('status_not_controllable_hint')}
                    </p>
                ) : (
                    <ConflictResolver />
                )}
            </div>
        </div>
    );
};

export default ConflictNotice;
