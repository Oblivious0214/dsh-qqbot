/**
 * qqbot 预设内全部提示词段落和 context 的 order，只在这里定义。
 * 其他文件和插件不写数字；外部插件统一落在 EXT 位置，同位置按名称排序。
 * 布局和缓存影响见 docs/architecture.md 第 3 节。
 */
/**
 * RC1 按此顺序分别准入。旧宿主按同一顺序拼成 qqbot:prompt。
 */
export declare const SECTION_ORDER: {
    readonly JB_HEAD: 100;
    readonly PERSONA: 200;
    readonly JB_MID: 300;
    readonly FORMAT_SEGMENT: 400;
    readonly FORMAT_MEME: 410;
    readonly FORMAT_VOICE: 420;
    readonly DYNAMICS_TOOL: 430;
    readonly IMAGE_TOOL: 440;
    readonly EXT: 500;
    readonly ROLE_MEMORY: 800;
    readonly JB_TAIL: 900;
};
/** 旧宿主 complete section 的诊断位置。 */
export declare const PROMPT_ORDER = 0;
/** DSH 自带 context 在 100–210，qqbot:runtime 排在它们之后。 */
export declare const CONTEXT_ORDER: {
    readonly RUNTIME: 1000;
    readonly ROLE_DYNAMICS: 1010;
};
export declare const SECTION_NAME: {
    readonly PROMPT: "qqbot:prompt";
    readonly JB_HEAD: "qqbot:jb-head";
    readonly PERSONA: "qqbot:persona";
    readonly JB_MID: "qqbot:jb-mid";
    readonly FORMAT_SEGMENT: "qqbot:format-segment";
    readonly FORMAT_MEME: "qqbot:format-meme";
    readonly FORMAT_VOICE: "qqbot:format-voice";
    readonly DYNAMICS_TOOL: "qqbot:dynamics-tool";
    readonly IMAGE_TOOL: "qqbot:image-tool";
    readonly JB_TAIL: "qqbot:jb-tail";
    readonly EXT_PREFIX: "qqbot:ext:";
    readonly ROLE_MEMORY: "qqbot:role-memory";
};
export declare const CONTEXT_NAME: {
    readonly RUNTIME: "qqbot:runtime";
    readonly ROLE_DYNAMICS: "qqbot:role-dynamics";
};
