import type { RelaySettings } from './types.ts';
export declare const domainPattern: RegExp;
export declare function validHost(host: string): boolean;
export declare function relayBase(value: string): string;
export declare function relayModel(value: string): string;
export declare function relaySize(value: unknown): RelaySettings['size'];
