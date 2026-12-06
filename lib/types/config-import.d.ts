import type { QqbotData } from './content.ts';
import { type ConfigPreview, type ConfigResult } from './config-types.ts';
import type { RoleDynamicsService } from './role-dynamics/service.ts';
type ImportFault = (stage: 'roles' | 'image' | 'presets' | 'committed') => void;
export declare function imageSettingsFile(data: QqbotData): string;
export declare function previewConfiguration(data: QqbotData, value: unknown, options: unknown): ConfigPreview;
export declare function importConfiguration(data: QqbotData, value: unknown, options: unknown, revision: unknown, fault?: ImportFault): ConfigResult;
export declare function importConfigurationWithDynamics(data: QqbotData, value: unknown, options: unknown, revision: unknown, host?: {
    core: RoleDynamicsService;
    prepareRole(id: string): Promise<void>;
}): Promise<ConfigResult>;
/** 旧版导入清单仍可恢复。新导入复用角色事务的恢复入口。 */
export declare function recoverConfigurationImports(data: QqbotData): void;
export {};
