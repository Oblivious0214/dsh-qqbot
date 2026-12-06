export interface MotionPacing {
    /** 新动作段落停留的秒数。 */
    readonly seconds: number;
}
export declare const DEFAULT_PACING: MotionPacing;
export declare const PACING_SECONDS: {
    readonly min: 1;
    readonly max: 120;
};
/** 旧版本保存的 min/max/speed 没有 seconds，按默认处理。 */
export declare function parsePacing(value: unknown): MotionPacing;
/** 时钟按下一段及当前打字档位计算基础间隔。 */
export declare function pacingHold(typingMs: number, fresh: boolean, pacing: MotionPacing): number;
