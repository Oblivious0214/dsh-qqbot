/** QQ Bot 自有数据维护接口，两端共用。 */
export const DATA_ROOT_BUSY = 'QQ Bot 的数据正在被另一个 DeepSeek Harness 使用，这里暂不启用。关闭另一个后重启即可。'
export const MAINTENANCE_PATH = '/api/qqbot/maintenance'
export type CleanupKind = 'cache' | 'all'
export interface MaintenanceView {
  readonly cacheEpoch: string
  readonly dataEpoch: string
}
