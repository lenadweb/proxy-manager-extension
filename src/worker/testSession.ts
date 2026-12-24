import { ProxyProfile } from 'src/shared/types';

export type TestSession = {
    proxy: ProxyProfile;
    errorCode: string | null;
};

let session: TestSession | null = null;

export const startTestSession = (proxy: ProxyProfile): void => {
    session = { proxy, errorCode: null };
};

export const endTestSession = (): void => {
    session = null;
};

export const getTestSession = (): TestSession | null => session;

export const recordTestError = (errorCode: string): void => {
    if (session && !session.errorCode) session.errorCode = errorCode;
};
