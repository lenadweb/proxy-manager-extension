import { FC } from 'react';
import { Activity, Check } from 'lucide-react';
import { t } from 'src/shared/i18n';
import { ProxyTestResult } from 'src/shared/proxyTest';
import Button, { ButtonVariant } from 'src/popup/components/Button';
import TestResult from './TestResult';

type Props = {
    isTesting: boolean;
    testResult: ProxyTestResult | null;
    onTest: () => void;
    canSuggestCountry: (countryCode: string) => boolean;
    onUseCountry: (countryCode: string) => void;
};

const FormFooter: FC<Props> = ({
    isTesting,
    testResult,
    onTest,
    canSuggestCountry,
    onUseCountry,
}) => (
    <div className="sticky bottom-0 -mx-3 mt-auto space-y-2.5 bg-linear-to-t from-background from-70% to-background/0 px-3 pt-6 pb-3">
        {testResult && !isTesting && (
            <TestResult
                result={testResult}
                canSuggestCountry={canSuggestCountry}
                onUseCountry={onUseCountry}
            />
        )}
        <div className="flex gap-2">
            <Button icon={Activity} isLoading={isTesting} onClick={onTest}>
                {t(isTesting ? 'testing' : 'test')}
            </Button>
            <Button
                type="submit"
                variant={ButtonVariant.Primary}
                icon={Check}
                className="flex-1"
            >
                {t('save')}
            </Button>
        </div>
    </div>
);

export default FormFooter;
