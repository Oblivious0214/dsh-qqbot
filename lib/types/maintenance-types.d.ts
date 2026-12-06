/** QQ Bot 自有数据维护接口，两端共用。 */
export declare const DATA_ROOT_BUSY = "QQ Bot \u7684\u6570\u636E\u6B63\u5728\u88AB\u53E6\u4E00\u4E2A DeepSeek Harness \u4F7F\u7528\uFF0C\u8FD9\u91CC\u6682\u4E0D\u542F\u7528\u3002\u5173\u95ED\u53E6\u4E00\u4E2A\u540E\u91CD\u542F\u5373\u53EF\u3002";
export declare const MAINTENANCE_PATH = "/api/qqbot/maintenance";
export type CleanupKind = 'cache' | 'all';
export interface MaintenanceView {
    readonly cacheEpoch: string;
    readonly dataEpoch: string;
}
