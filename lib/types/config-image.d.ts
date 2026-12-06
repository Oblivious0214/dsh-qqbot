import { type Stored } from './image-generation/settings.ts';
import { type HamuSettings, type ImageSettings, type PromptValues, type FlexRecipes } from './image-generation/types.ts';
export interface PackageImageSettings extends Partial<Pick<ImageSettings, 'ratio' | 'promptStyle'>> {
    hamubox?: Partial<Pick<HamuSettings, 'model' | 'resolution' | 'queue' | 'tuning'>>;
}
export interface PackageImage {
    prompts?: Partial<PromptValues>;
    settings?: PackageImageSettings;
}
export interface PackageRoleImage {
    appearance?: string;
    hamubox?: {
        recipes: FlexRecipes;
    };
}
export declare function parsePackageImage(value: unknown): PackageImage | undefined;
export declare function parsePackageRoleImage(value: unknown): PackageRoleImage;
export declare function globalPackageImage(settings: Stored): PackageImage;
export declare function rolePackageImage(settings: Stored, id: string): PackageRoleImage | undefined;
export declare function applyPackageImage(settings: Stored, image: PackageImage): void;
export declare function applyRolePackageImage(settings: Stored, id: string, image: PackageRoleImage): void;
