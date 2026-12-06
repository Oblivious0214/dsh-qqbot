export const ROOT_CLASS = 'dsh-toy-buttplug'

export const TOY_CSS = `
.${ROOT_CLASS}.tb-embedded { min-width: 0; width: 100%; }
.${ROOT_CLASS}.tb-embedded .tb-scroll { overflow: visible; }
/* 嵌在 QQ Bot 设置里时与其他页一致：分区用分隔线，不加卡片边框；折叠区与角色页的折叠区同款。 */
.${ROOT_CLASS}.tb-embedded .tb-live, .${ROOT_CLASS}.tb-embedded .tb-scroll { padding: 0; max-height: none; overflow: visible; }
.${ROOT_CLASS}.tb-embedded .tb-scroll { gap: 0; }
.${ROOT_CLASS}.tb-embedded .tb-draft { gap: 0; }
.${ROOT_CLASS}.tb-embedded .tb-card { border: 0; border-radius: 0; border-bottom: 0.5px solid var(--dsw-alias-border-l2); padding: 16px 0; gap: 12px; }
.${ROOT_CLASS}.tb-embedded .tb-live .tb-card { padding: 0 0 16px; }
.${ROOT_CLASS}.tb-embedded .tb-footer { padding: 10px 0 0; border-top: 1px solid var(--dsw-alias-border-l2); }
.${ROOT_CLASS} .tb-fold > summary { display: flex; align-items: center; gap: 8px; list-style: none; cursor: pointer; font-weight: 600; }
.${ROOT_CLASS} .tb-fold > summary::-webkit-details-marker { display: none; }
.${ROOT_CLASS} .tb-fold > summary::before { content: '›'; font-size: 18px; line-height: 1; transition: transform .12s; }
.${ROOT_CLASS} .tb-fold[open] > summary::before { transform: rotate(90deg); }
.${ROOT_CLASS} .tb-subsettings[open] > :not(summary) { margin-top: 12px; }
.${ROOT_CLASS}.tb-embedded .tb-footer { position: sticky; bottom: 0; background: var(--dsw-alias-bg-layer-1); z-index: 1; }

span.${ROOT_CLASS} { display: contents; }
.${ROOT_CLASS} .tb-trigger { appearance: none; border: 0; border-radius: var(--dsw-radius-sm, 8px); background: transparent; min-height: 30px; padding: 4px 8px;
  font: inherit; font-size: 13px; white-space: nowrap; cursor: pointer; color: var(--dsw-alias-label-secondary); flex: none; }
.${ROOT_CLASS} .tb-trigger:hover, .${ROOT_CLASS} .tb-trigger[aria-expanded="true"] { background: var(--dsw-alias-bg-layer-1); }
.${ROOT_CLASS} .tb-trigger[data-active] { color: var(--dsw-alias-brand-primary); }
.${ROOT_CLASS} .tb-trigger:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
[role="dialog"].${ROOT_CLASS}.tb-window { display: flex; flex-direction: column; width: min(760px, 100%); max-height: 100%; padding: 0;
  gap: 0; color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 22px; }
.${ROOT_CLASS} .tb-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 20px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2); flex: none; }
.${ROOT_CLASS} .tb-header h2 { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; }
.${ROOT_CLASS} .tb-scroll { overflow: auto; overscroll-behavior: contain; min-height: 0; padding: 16px 20px; display: flex; flex-direction: column; gap: 12px; }
.${ROOT_CLASS} .tb-live { flex: none; padding: 12px 20px 0; max-height: 42vh; overflow: auto; }
.${ROOT_CLASS} .tb-live .tb-card { padding: 10px 12px; }
.${ROOT_CLASS} .tb-live-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.${ROOT_CLASS} .tb-live-actions > button { min-width: 0; padding-inline: 8px; white-space: nowrap; }
.${ROOT_CLASS}.tb-panel { height: min(800px, 100%); }
.${ROOT_CLASS}.tb-panel > .tb-scroll { flex: 1; }
.${ROOT_CLASS} .tb-draft { border: 0; padding: 0; margin: 0; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
[role="dialog"].${ROOT_CLASS}.tb-confirm { width: min(420px, 100%); font-size: 14px; line-height: 22px; }
[role="dialog"].${ROOT_CLASS}.tb-device-intro { width: min(520px, 100%); max-height: 100%; font-size: 14px; line-height: 22px; }
.${ROOT_CLASS} .tb-intro-scroll { min-height: 0; overflow: auto; overscroll-behavior: contain; }
.${ROOT_CLASS}.tb-device-intro > :last-child { flex-shrink: 0; }
.${ROOT_CLASS} .tb-intro-content { display: flex; flex-direction: column; gap: 16px; min-width: 0; overflow-wrap: anywhere; }
.${ROOT_CLASS} .tb-intro-content img { display: block; width: 100%; height: auto; border-radius: var(--dsw-radius-md, 8px); }
.${ROOT_CLASS} .tb-intro-content p { margin: 0; white-space: pre-wrap; }
.${ROOT_CLASS} .tb-scroll > p { margin: 0; }
.${ROOT_CLASS} .tb-footer { display: flex; align-items: center; gap: 10px; padding: 12px 20px; border-top: 0.5px solid var(--dsw-alias-border-l2); flex: none; justify-content: flex-end; }
.${ROOT_CLASS} .tb-footer-status { flex: 1; min-width: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.${ROOT_CLASS} .tb-footer-status[data-error] { color: var(--dsw-alias-state-error-primary, #d43d45); }
.${ROOT_CLASS} .tb-card { border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 12px); padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.${ROOT_CLASS} .tb-card h3 { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; }
.${ROOT_CLASS} .tb-card p { margin: 0; }
.${ROOT_CLASS} .tb-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.${ROOT_CLASS} .tb-safety-words { display: flex; flex-wrap: wrap; gap: 8px; }
.${ROOT_CLASS} .tb-safety-word { display: inline-flex; align-items: center; gap: 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; padding: 2px 8px; min-width: 0; overflow-wrap: anywhere; }
.${ROOT_CLASS} .tb-safety-word button { border: 0; background: transparent; color: inherit; cursor: pointer; font: inherit; padding: 0 4px; }
.${ROOT_CLASS} .tb-compact-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 24px; min-width: 0; }
.${ROOT_CLASS} .tb-compact-field { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.${ROOT_CLASS} .tb-compact-field > span { min-width: 70px; }
.${ROOT_CLASS} .tb-compact-field select { width: 140px; max-width: 100%; }
.${ROOT_CLASS} .tb-number.tb-number-compact { display: flex; flex-wrap: wrap; gap: 8px; }
.${ROOT_CLASS} .tb-number-compact .tb-number-value input { width: 76px; }
.${ROOT_CLASS} .tb-hotkey-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.${ROOT_CLASS} .tb-hotkey-row > span { flex: 0 0 84px; }
.${ROOT_CLASS} .tb-hotkey-row > .tb-row { min-width: 0; }
.${ROOT_CLASS} .tb-hotkey-row .tb-hotkey { width: 180px; max-width: 100%; flex: 0 1 180px; }
.${ROOT_CLASS} .tb-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 8px 16px; }
.${ROOT_CLASS} .tb-hint, .${ROOT_CLASS} small { font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.${ROOT_CLASS} .tb-hint[data-error], .${ROOT_CLASS} .tb-error { font-size: 13px; line-height: 20px; color: var(--dsw-alias-state-error-primary, #d43d45); }
.${ROOT_CLASS} .tb-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.${ROOT_CLASS} .tb-field > span { font-weight: 500; }
.${ROOT_CLASS} .tb-field-inline { display: flex; align-items: center; gap: 6px; }
.${ROOT_CLASS} input:not([type]), .${ROOT_CLASS} input[type="number"], .${ROOT_CLASS} select, .${ROOT_CLASS} textarea {
  box-sizing: border-box; padding: 6px 10px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px; min-width: 0; }
.${ROOT_CLASS} input:not([type]), .${ROOT_CLASS} input[type="number"], .${ROOT_CLASS} select { height: 36px; }
/* 与宿主设置控件保持相同字号，只作用于联动弹窗。 */
.${ROOT_CLASS}.tb-window button:not([role="switch"]) { font-family: inherit; font-size: 14px; line-height: 22px; min-height: 36px; }
.${ROOT_CLASS} input:not([type]):focus-visible, .${ROOT_CLASS} input[type="number"]:focus-visible,
.${ROOT_CLASS} select:focus-visible, .${ROOT_CLASS} textarea:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.${ROOT_CLASS} input:disabled, .${ROOT_CLASS} select:disabled { color: var(--dsw-alias-label-secondary); }
.${ROOT_CLASS} textarea { resize: vertical; }
.${ROOT_CLASS} .tb-number, .${ROOT_CLASS} .tb-dual { display: grid; grid-template-columns: 96px minmax(0, 1fr) 124px; align-items: center; gap: 8px 12px; }
.${ROOT_CLASS} .tb-number-control { display: contents; }
.${ROOT_CLASS} .tb-number-value { display: flex; align-items: center; justify-content: flex-end; gap: 8px; min-width: 0; }
.${ROOT_CLASS} .tb-number-value input { box-sizing: border-box; width: 66px; text-align: right; font-variant-numeric: tabular-nums; }
.${ROOT_CLASS} span[title] { cursor: help; }
.${ROOT_CLASS} .tb-slider { position: relative; height: 24px; min-width: 0; margin: 0 8px; }
.${ROOT_CLASS} .tb-slider-track { position: absolute; top: 10px; left: 0; right: 0; height: 4px; border-radius: 4px; pointer-events: none;
  background: linear-gradient(to right, var(--dsw-alias-border-l4) var(--tb-a), var(--dsw-alias-brand-primary) var(--tb-a),
    var(--dsw-alias-brand-primary) var(--tb-b), var(--dsw-alias-border-l4) var(--tb-b)); }
.${ROOT_CLASS} .tb-slider[data-cuts="stroke"] .tb-slider-track { background: var(--dsw-alias-border-l4); }
.${ROOT_CLASS} .tb-slider[data-cuts="speed"] .tb-slider-track { background: linear-gradient(to right,
  var(--tb-low) var(--tb-a), var(--tb-medium) var(--tb-a), var(--tb-medium) var(--tb-b), var(--tb-high) var(--tb-b)); }
.${ROOT_CLASS} .tb-slider input[type="range"] { position: absolute; top: 0; left: -8px; width: calc(100% + 16px); height: 24px; margin: 0; padding: 0;
  background: none; appearance: none; -webkit-appearance: none; cursor: pointer; }
.${ROOT_CLASS} .tb-slider[data-dual] input[type="range"] { pointer-events: none; }
.${ROOT_CLASS} .tb-slider input[type="range"]::-webkit-slider-runnable-track { height: 4px; background: transparent; }
.${ROOT_CLASS} .tb-slider input[type="range"]::-moz-range-track { height: 4px; background: transparent; }
.${ROOT_CLASS} .tb-slider input[type="range"]::-moz-range-progress { background: transparent; }
.${ROOT_CLASS} .tb-slider input[type="range"]::-webkit-slider-thumb { appearance: none; -webkit-appearance: none; box-sizing: border-box; width: 16px; height: 16px; margin-top: -6px; border-radius: 50%;
  border: 2px solid var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-3, #fff); cursor: pointer; pointer-events: auto; }
.${ROOT_CLASS} .tb-slider input[type="range"]::-moz-range-thumb { box-sizing: border-box; width: 16px; height: 16px; border-radius: 50%;
  border: 2px solid var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-3, #fff); cursor: pointer; pointer-events: auto; }
.${ROOT_CLASS} .tb-slider[data-cuts="speed"] input:first-of-type::-webkit-slider-thumb { border-color: var(--tb-low); }
.${ROOT_CLASS} .tb-slider[data-cuts="speed"] input:last-of-type::-webkit-slider-thumb { border-color: var(--tb-high); }
.${ROOT_CLASS} .tb-slider[data-cuts="speed"] input:first-of-type::-moz-range-thumb { border-color: var(--tb-low); }
.${ROOT_CLASS} .tb-slider[data-cuts="speed"] input:last-of-type::-moz-range-thumb { border-color: var(--tb-high); }
.${ROOT_CLASS} .tb-slider input[type="range"]:focus-visible { outline: none; }
.${ROOT_CLASS} .tb-slider input[type="range"]:focus-visible::-webkit-slider-thumb { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.${ROOT_CLASS} .tb-slider input[type="range"]:focus-visible::-moz-range-thumb { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.${ROOT_CLASS} .tb-slider:has(input:disabled) { opacity: .5; }
.${ROOT_CLASS} .tb-slider input:disabled::-webkit-slider-thumb { cursor: default; }
.${ROOT_CLASS} .tb-slider input:disabled::-moz-range-thumb { cursor: default; }
.${ROOT_CLASS} .tb-dual output { text-align: right; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.${ROOT_CLASS} .tb-definition { display: grid; grid-template-columns: 96px minmax(0, 1fr); column-gap: 12px; margin: 4px 0; }
.${ROOT_CLASS} .tb-definition[data-kind="speed"] { --tb-low: #249965; --tb-medium: #d6a321; --tb-high: #e45962; }
.${ROOT_CLASS} .tb-definition-label { padding-top: 2px; }
.${ROOT_CLASS} .tb-definition-label small { display: block; }
.${ROOT_CLASS} .tb-definition-content { min-width: 0; }
.${ROOT_CLASS} .tb-cut-values { position: relative; height: 20px; margin: 0 8px; font-size: 13px; line-height: 20px;
  color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.${ROOT_CLASS} .tb-cut-values > output { position: absolute; top: 0; white-space: nowrap; }
.${ROOT_CLASS} .tb-definition[data-kind="speed"] .tb-cut-values > output[data-index="0"] { color: color-mix(in srgb, var(--tb-low), var(--dsw-alias-label-primary) 22%); }
.${ROOT_CLASS} .tb-definition[data-kind="speed"] .tb-cut-values > output[data-index="1"] { color: color-mix(in srgb, var(--tb-high), var(--dsw-alias-label-primary) 22%); }
.${ROOT_CLASS} .tb-band-ranges { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 4px; font-size: 13px;
  line-height: 20px; text-align: center; font-variant-numeric: tabular-nums; }
.${ROOT_CLASS} .tb-band-ranges > span { display: flex; flex-direction: column; min-width: 0; }
.${ROOT_CLASS} .tb-band-ranges output { white-space: nowrap; }
.${ROOT_CLASS} .tb-definition[data-kind="speed"] .tb-band-ranges > span:nth-child(1) { color: color-mix(in srgb, var(--tb-low), var(--dsw-alias-label-primary) 22%); }
.${ROOT_CLASS} .tb-definition[data-kind="speed"] .tb-band-ranges > span:nth-child(2) { color: color-mix(in srgb, var(--tb-medium), var(--dsw-alias-label-primary) 22%); }
.${ROOT_CLASS} .tb-definition[data-kind="speed"] .tb-band-ranges > span:nth-child(3) { color: color-mix(in srgb, var(--tb-high), var(--dsw-alias-label-primary) 22%); }
.${ROOT_CLASS} .tb-high-preference { min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.${ROOT_CLASS} .tb-high-choice { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.${ROOT_CLASS} .tb-high-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(200px, 100%), 1fr)); align-items: start; gap: 12px; width: 100%; }
.${ROOT_CLASS} .tb-high-card { display: flex; flex-direction: column; gap: 12px; min-width: 0; padding: 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 12px); }
.${ROOT_CLASS} .tb-high-card-select { display: flex; flex-direction: column; gap: 12px; min-width: 0; cursor: pointer; }
.${ROOT_CLASS} .tb-high-card[data-selected] { border-color: var(--tb-pool-color); background: color-mix(in srgb, var(--tb-pool-color), transparent 94%); }
.${ROOT_CLASS} .tb-high-card:focus-within { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.${ROOT_CLASS} .tb-high-card input[type="radio"] { flex: none; width: 14px; height: 14px; margin: 0; accent-color: var(--tb-pool-color); }
.${ROOT_CLASS} .tb-high-card-title { display: flex; align-items: center; gap: 8px; font-size: 14px; line-height: 20px; }
.${ROOT_CLASS} .tb-high-card svg { display: block; min-width: 0; width: 100%; height: 72px; color: color-mix(in srgb, var(--tb-pool-color), var(--dsw-alias-label-primary) 22%); }
.${ROOT_CLASS} .tb-high-card-footer { min-width: 0; }
.${ROOT_CLASS} .tb-high-preference .tb-number { display: flex; flex-direction: column; align-items: stretch; gap: 8px; margin: 0; }
.${ROOT_CLASS} .tb-high-preference .tb-number-control { display: grid; grid-template-columns: minmax(0, 1fr) 74px; align-items: center; gap: 8px; min-width: 0; width: 100%; }
.${ROOT_CLASS} .tb-high-preference .tb-number-value input { width: 54px; }
.${ROOT_CLASS} .tb-hotkey { width: 180px; max-width: 100%; cursor: pointer; }
.${ROOT_CLASS} .tb-level-text { display: flex; flex-direction: column; gap: 6px; }
.${ROOT_CLASS} .tb-level-text > summary { cursor: pointer; }
.${ROOT_CLASS} .tb-level-text[open] > summary { margin-bottom: 6px; }
.${ROOT_CLASS} .tb-level-text textarea { width: 100%; box-sizing: border-box; }
@media (max-width: 560px) {
  .${ROOT_CLASS} .tb-header, .${ROOT_CLASS} .tb-footer { padding: 10px 12px; }
  .${ROOT_CLASS} .tb-scroll { padding: 12px; }
  .${ROOT_CLASS} .tb-live { padding: 8px 12px 0; }
  .${ROOT_CLASS} .tb-number, .${ROOT_CLASS} .tb-dual { grid-template-columns: 1fr 124px; gap: 6px 12px; }
  .${ROOT_CLASS} .tb-number-control > .tb-slider, .${ROOT_CLASS} .tb-dual > .tb-slider { grid-column: 1 / -1; grid-row: 2; }
  .${ROOT_CLASS} .tb-definition { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .${ROOT_CLASS} .tb-definition-label { display: flex; align-items: center; justify-content: space-between; padding: 0; }
  .${ROOT_CLASS} .tb-band-ranges { font-size: 13px; gap: 4px; }
  .${ROOT_CLASS} .tb-high-preference .tb-number-control > .tb-slider { grid-column: 1; grid-row: 1; }
}
`
