/** 可分享配置包只使用名称；本机内部键、凭据和授权不进入配置包。 */
export declare const CONFIG_PATH = "/api/qqbot/config";
export declare const CONFIG_MAX_BYTES: number;
export interface ConfigOptions {
    readonly presets: boolean;
    readonly roles: boolean;
    readonly conflict: 'skip' | 'copy' | 'overwrite';
    readonly image?: boolean;
}
/** 缺少或为空的分类不参与导入；完整格式仍由服务端校验。 */
export declare function configImportContents(value: unknown): Pick<ConfigOptions, 'presets' | 'roles' | 'image'>;
export interface ConfigEntry {
    readonly kind: 'preset' | 'role';
    readonly name: string;
    readonly target: string;
    readonly status: 'add' | 'skip' | 'update';
    readonly image?: boolean;
}
export interface ConfigPreview {
    readonly entries: readonly ConfigEntry[];
    readonly revision: string;
    readonly image?: {
        readonly prompts: readonly string[];
        readonly settings: readonly string[];
    };
}
export type ConfigRequest = {
    readonly action: 'preview' | 'import';
    readonly config: unknown;
    readonly options: ConfigOptions;
    readonly revision?: string;
};
export interface ConfigResult {
    readonly presets: number;
    readonly roles: number;
    readonly skipped: number;
    readonly updated?: number;
    readonly image?: boolean;
}
