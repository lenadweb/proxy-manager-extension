import { FC, FormEvent, useState } from 'react';
import { ProxyIconKind, ProxyProfile } from 'src/shared/types';
import { FormSection, FormState } from 'src/popup/popupState';
import { getFlagUrl } from 'src/popup/components/ProxyIcon/countries';
import AuthSection from './AuthSection';
import BypassSection from './BypassSection';
import ConnectionSection from './ConnectionSection';
import FormFooter from './FormFooter';
import FormHeader from './FormHeader';
import { useProxyForm } from './useProxyForm';
import { useProxyTest } from './useProxyTest';

type Props = {
    form: FormState;
    onFormChange: (form: FormState) => void;
    onSave: (proxy: ProxyProfile) => void;
    onCancel: () => void;
};

const ProxyForm: FC<Props> = ({ form, onFormChange, onSave, onCancel }) => {
    const {
        draft,
        errors,
        connectionSignature,
        updateDraft,
        changeScheme,
        fillFromProxyString,
        isSectionOpen,
        toggleFormSection,
        selectIcon,
        buildProfile,
    } = useProxyForm(form, onFormChange);
    const { result: testResult, runTest } = useProxyTest(connectionSignature);
    const [isTesting, setIsTesting] = useState(false);
    const isNew = form.editingId === null;

    const handleTest = () => {
        const profile = buildProfile();
        if (!profile) return;

        setIsTesting(true);
        runTest(profile)
            .catch(console.error)
            .finally(() => setIsTesting(false));
    };

    const handleSubmit = (event: FormEvent) => {
        event.preventDefault();
        const profile = buildProfile();
        if (profile) onSave(profile);
    };

    const applyCountryIcon = (code: string) =>
        selectIcon({ kind: ProxyIconKind.Country, code });

    const canSuggestCountry = (code: string) =>
        !draft.icon && getFlagUrl(code) !== null;

    return (
        <form
            onSubmit={handleSubmit}
            noValidate
            className="flex flex-1 flex-col"
        >
            <FormHeader isNew={isNew} onBack={onCancel} />

            <div className="space-y-2.5">
                <ConnectionSection
                    draft={draft}
                    errors={errors}
                    isNew={isNew}
                    isIconPickerOpen={isSectionOpen(FormSection.Icon)}
                    onToggleIconPicker={() =>
                        toggleFormSection(FormSection.Icon)
                    }
                    onIconSelect={selectIcon}
                    onChange={updateDraft}
                    onSchemeChange={changeScheme}
                    onProxyString={fillFromProxyString}
                />
                <AuthSection
                    draft={draft}
                    isOpen={isSectionOpen(FormSection.Auth)}
                    onToggle={() => toggleFormSection(FormSection.Auth)}
                    onChange={updateDraft}
                />
                <BypassSection
                    value={draft.bypass}
                    isOpen={isSectionOpen(FormSection.Bypass)}
                    onToggle={() => toggleFormSection(FormSection.Bypass)}
                    onChange={(bypass) => updateDraft({ bypass })}
                />
            </div>

            <FormFooter
                isTesting={isTesting}
                testResult={testResult}
                onTest={handleTest}
                canSuggestCountry={canSuggestCountry}
                onUseCountry={applyCountryIcon}
            />
        </form>
    );
};

export default ProxyForm;
