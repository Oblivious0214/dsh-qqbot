import { type RoleLibrary } from '../roles.ts';
export declare function appearanceInput(roles: RoleLibrary, roleId: string): Promise<{
    input: {
        roleName: string;
        text: string;
    };
    truncated: boolean;
}>;
