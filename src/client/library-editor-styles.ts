import { SETTINGS_CSS } from './settings-style.ts'
import { VOICE_EDITOR_CSS } from './voice-style.ts'
import { PHONE_SETTINGS_CSS } from './phone-settings.tsx'
import { DYNAMICS_CSS } from './dynamics-editor.tsx'
import { IMAGE_SETTINGS_CSS } from './image-settings-style.ts'

/** 所有样式都在这个根 class 下（CLAUDE.md 隔离原则第 3 条）。 */
export const EDITOR_CLASS = 'dsh-qqbot-library'

export const EDITOR_CSS = `
${DYNAMICS_CSS}
${VOICE_EDITOR_CSS}
${PHONE_SETTINGS_CSS}
${IMAGE_SETTINGS_CSS}
[role="dialog"].${EDITOR_CLASS} { width: min(960px, 100%); height: calc(64vh + 160px); max-height: 100%; font-size: 14px; line-height: 22px; }
.${EDITOR_CLASS} .ql-modal-content, .${EDITOR_CLASS} .ql-modal-content > :last-child { flex: 1; min-height: 0; }
.${EDITOR_CLASS} .ql-modal-content > :first-child { flex-shrink: 0; }
.${EDITOR_CLASS} .ql-heading { display:flex; align-items:center; gap:10px; padding-right:42px; flex:none; }
.${EDITOR_CLASS} .ql-heading h2 { margin:0; font-size:18px; }
.${EDITOR_CLASS} .ql-close { position:absolute; right:20px; top:20px; }
.${EDITOR_CLASS} .ql-dialog-layout { display:flex; flex-direction:column; flex:1; min-height:0; padding:24px; gap:14px; }
.${EDITOR_CLASS} .ql-update-dot { width:7px; height:7px; border-radius:50%; background:#e5484d; display:inline-block; margin-right:5px; }
.${EDITOR_CLASS} .ql-body { flex: 1; display: flex; flex-direction: column; gap: 10px; min-height: 0; }
.${EDITOR_CLASS} .ql-page { flex: 1; min-height: 0; display: flex; overflow: hidden; }
.${EDITOR_CLASS} .ql-page > .ql-main, .${EDITOR_CLASS} .ql-page > .qv-page { flex: 1; height: 100%; min-height: 0; min-width: 0; }
.${EDITOR_CLASS} .ql-tabs { display: flex; gap: 6px; }
/* 与 DSH 设置页一致：正文和控件 14/22，辅助文字 13/20；仅作用于本编辑器。 */
.${EDITOR_CLASS} .ql-body button { font-size: 14px; line-height: 22px; min-height: 36px; }
.${EDITOR_CLASS} .ql-data-section { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding: 12px 0; }
.${EDITOR_CLASS} .ql-import-button { margin-left: auto; }
.${EDITOR_CLASS} .ql-main { display: flex; gap: 12px; height: 64vh; min-height: 320px; }
.${EDITOR_CLASS} .ql-list { flex: 0 0 200px; display: flex; flex-direction: column; gap: 2px; overflow: auto; border-right: 0.5px solid var(--dsw-alias-border-l2); padding-right: 8px; }
.${EDITOR_CLASS} .ql-row { display: flex; align-items: center; gap: 6px; width: 100%; padding: 6px 8px; border: none; border-radius: var(--dsw-radius-sm); background: none; color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
.${EDITOR_CLASS} .ql-row:hover { background: var(--dsw-alias-bg-layer-1); }
.${EDITOR_CLASS} .ql-row[aria-current="true"] { background: var(--dsw-alias-bg-layer-2); font-weight: 600; }
.${EDITOR_CLASS} .ql-row .ql-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.${EDITOR_CLASS} .ql-form { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 10px; overflow: auto; border: 0; margin: 0; padding: 0 4px 0 0; }
.${EDITOR_CLASS} .ql-form.ql-editor { overflow: hidden; min-height: 0; padding: 0; gap: 0; }
.${EDITOR_CLASS} .ql-fields { overflow: auto; min-height: 0; flex: 1; display: flex; flex-direction: column; gap: 10px; padding: 0 4px 12px 0; }
.${EDITOR_CLASS} .ql-settings-scroll { --qq-settings-page-gap: 12px; box-sizing: border-box; overflow: auto; scrollbar-gutter: stable; padding: 2px 8px 8px 0; }
@media (max-width: 580px) { .${EDITOR_CLASS} .ql-settings-scroll { padding-right: 2px; } }
.${EDITOR_CLASS} .ql-fields > * { flex-shrink: 0; }
.${EDITOR_CLASS} .ql-savebar { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; border-top: 1px solid var(--dsw-alias-border-l2); padding: 10px 0 0; }
.${EDITOR_CLASS} .ql-save-status { flex: 1; min-width: 80px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.${EDITOR_CLASS}.ql-prompt-dialog .ql-fields > .ql-field:has(> textarea) { flex: 1; min-height: 180px; }
.${EDITOR_CLASS}.ql-prompt-dialog .ql-fields > .ql-field > textarea { flex: 1; min-height: 120px; resize: none; }
.${EDITOR_CLASS} .ql-body, .${EDITOR_CLASS} .ql-main { min-height: 0; }
.${EDITOR_CLASS} .ql-tabs { flex-wrap: wrap; flex-shrink: 0; }
.${EDITOR_CLASS} .ql-field > input[type="number"] { width: 120px; max-width: 100%; }
.${EDITOR_CLASS} .ql-field > input:not([type="number"]):not([type="range"]):not([type="checkbox"]):not([type="radio"]) { width: 100%; max-width: 360px; min-width: 0; box-sizing: border-box; }
.${EDITOR_CLASS} .ql-field > select { align-self: flex-start; max-width: 100%; width: auto; }
.${EDITOR_CLASS} .ql-example-fold { flex: none; margin-top: 8px; }
.${EDITOR_CLASS} .ql-example-fold > summary { cursor: pointer; font-size: 14px; margin-bottom: 8px; }
.${EDITOR_CLASS} .ql-example { border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px; overflow: hidden; font-size: 14px; }
.${EDITOR_CLASS} .ql-example [data-chat-flow] { display: flex; flex-direction: column; gap: 18px; box-sizing: border-box; }
.${EDITOR_CLASS} .ql-example-user-row { display: flex; justify-content: flex-end; }
.${EDITOR_CLASS} .ql-example-user { padding: 9px 14px; background: var(--dsw-specific-bubble); max-width: 85%; overflow-wrap: anywhere; }
.${EDITOR_CLASS} .ql-group { flex: none; border-top: 1px solid var(--dsw-alias-border-l2); }
.${EDITOR_CLASS} .ql-group > summary { display: flex; align-items: center; gap: 8px; list-style: none; padding: 12px 0; cursor: pointer; font-size: 14px; color: var(--dsw-alias-label-primary); }
.${EDITOR_CLASS} .ql-group > summary::-webkit-details-marker { display: none; }
.${EDITOR_CLASS} .ql-group > summary > strong { flex: none; }
.${EDITOR_CLASS} .ql-group > summary::before { content: '›'; font-size: 18px; line-height: 1; transition: transform .12s; }
.${EDITOR_CLASS} .ql-group[open] > summary::before { transform: rotate(90deg); }
.${EDITOR_CLASS} .ql-group-body { display: flex; flex-direction: column; gap: 12px; padding: 0 0 6px; }
.${EDITOR_CLASS} .qm-choices { margin: 0; padding: 0; border: 0; min-width: 0; display: flex; flex-wrap: wrap; gap: 8px 16px; }
.${EDITOR_CLASS} .qm-choices > legend { padding: 0 0 6px; font-size: 14px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.${EDITOR_CLASS} .qm-choices .ql-toggle { max-width: 100%; overflow-wrap: anywhere; }
.${EDITOR_CLASS} .qm-choices input { flex: none; }
.${EDITOR_CLASS} .ql-field { display: flex; flex-direction: column; gap: 4px; }
.${EDITOR_CLASS} .ql-identity { flex: none; width: min(280px, 100%); }
.${EDITOR_CLASS} .ql-identity > .ql-field { min-width: 0; }
.${EDITOR_CLASS} .ql-identity input { min-width: 0; width: 100%; box-sizing: border-box; }
.${EDITOR_CLASS} .ql-field.ql-inline { flex-direction: row; align-items: center; justify-content: flex-start; gap: 12px; min-width: 0; }
.${EDITOR_CLASS} .ql-inline > span { flex: none; }
.${EDITOR_CLASS} .ql-inline > select { min-width: 0; max-width: 65%; }
.${EDITOR_CLASS} .ql-inline > .ql-actions { min-width: 0; justify-content: flex-start; }
.${EDITOR_CLASS} .ql-inline > .ql-actions > select { min-width: 0; max-width: 100%; }
.${EDITOR_CLASS} .ql-proactivity { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.${EDITOR_CLASS} .ql-proactivity-select { flex: 0 1 560px; min-width: 0; }
.${EDITOR_CLASS} .ql-proactivity-select > button { width: 100%; justify-content: space-between; text-align: left; white-space: normal; height: auto; }
.${EDITOR_CLASS} .ql-proactivity-select > button > span:first-child { min-width: 0; overflow-wrap: anywhere; }
.${EDITOR_CLASS} .ql-proactivity-select > button > span:last-child { flex: none; }
.dsh-qqbot-proactivity-menu { max-width: min(560px, calc(100vw - 24px)); }
.dsh-qqbot-proactivity-menu .ql-proactivity-option { display: flex; flex-direction: column; gap: 2px; white-space: normal; overflow-wrap: anywhere; }
.dsh-qqbot-proactivity-menu .ql-proactivity-option > strong { font-weight: 500; }
.dsh-qqbot-proactivity-menu .ql-proactivity-option > span { color: var(--dsw-alias-label-secondary); }
[role="dialog"].${EDITOR_CLASS}.ql-toy-prompts { width: min(560px, 100%); height: auto; }
.${EDITOR_CLASS} .ql-toy-prompts-content { min-height: 0; overflow: auto; }
.${EDITOR_CLASS}.ql-toy-prompts textarea { box-sizing: border-box; width: 100%; max-width: 100%; }
.${EDITOR_CLASS} .ql-avatar-control { position: relative; flex: none; }
.${EDITOR_CLASS} .ql-avatar-button { display: block; padding: 0; border: none; border-radius: 50%; background: none; cursor: pointer; }
.${EDITOR_CLASS} .ql-avatar-button:disabled { cursor: default; }
.${EDITOR_CLASS} .ql-empty-pane { flex: 1; min-width: 0; }
.${EDITOR_CLASS} .ql-persona-preview { width: 100%; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); font: inherit; text-align: left; cursor: pointer; }
.${EDITOR_CLASS} .ql-persona-preview > span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 22px; }
.${EDITOR_CLASS}.ql-persona-dialog .ql-persona-text { flex: 1; min-height: 0; width: 100%; resize: none; }
@media (max-width: 600px) {
  .${EDITOR_CLASS} .ql-main:has(> .ql-list) { flex-direction: column; gap: 8px; }
  .${EDITOR_CLASS} .ql-list { flex: 0 0 auto; flex-direction: row; border-right: 0; border-bottom: 0.5px solid var(--dsw-alias-border-l2); padding: 0 0 8px; }
  .${EDITOR_CLASS} .ql-list > button { flex: none; width: auto; }
  .${EDITOR_CLASS} .ql-list .ql-name { max-width: 120px; }
  .${EDITOR_CLASS} .ql-field.ql-inline { flex-wrap: wrap; gap: 4px 8px; }
  .${EDITOR_CLASS} .ql-inline > select { max-width: 100%; }
  .${EDITOR_CLASS} .ql-inline > .ql-actions { justify-content: flex-start; }
}
.${EDITOR_CLASS} .ql-field > span[title] { cursor: help; }
.${EDITOR_CLASS} .ql-field > span { font-size: 14px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.${EDITOR_CLASS} .ql-field > small, .${EDITOR_CLASS} .ql-note { font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.${EDITOR_CLASS} .ql-field input, .${EDITOR_CLASS} .ql-field select, .${EDITOR_CLASS} .ql-field textarea {
  padding: 6px 10px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px;
}
.${EDITOR_CLASS} .ql-field input:disabled { color: var(--dsw-alias-label-secondary); }
.${EDITOR_CLASS} .ql-field textarea { resize: vertical; font-family: var(--dsw-font-mono, monospace); font-size: 14px; line-height: 22px; }
.${EDITOR_CLASS} .ql-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.${EDITOR_CLASS} .ql-state { padding: 6px 10px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-1); font-size: 13px; line-height: 20px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.${EDITOR_CLASS} .ql-warn { color: var(--dsw-alias-state-warn-label); }
.${EDITOR_CLASS} .ql-empty { color: var(--dsw-alias-label-tertiary); font-size: 13px; line-height: 20px; }
.${EDITOR_CLASS} .qq-section { display: flex; flex-direction: column; gap: 12px; padding: 16px 0; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.${EDITOR_CLASS} .qq-section h3, .${EDITOR_CLASS} .dsh-toy-buttplug .tb-card h3 { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; }
.${EDITOR_CLASS} .ql-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px 32px; }
.${EDITOR_CLASS} .ql-toggle { display: flex; align-items: center; gap: 6px; font-size: 14px; color: var(--dsw-alias-label-primary); }
.${EDITOR_CLASS} .ql-avatar { width: 40px; height: 40px; border-radius: 50%; corner-shape: round; object-fit: cover; flex: none; }
.${EDITOR_CLASS} .ql-avatar-initial { display: flex; align-items: center; justify-content: center; background: var(--dsw-alias-brand-primary); color: #fff; font-weight: 600; }
.${EDITOR_CLASS} .ql-dual { display: grid; grid-template-columns: minmax(160px, 320px) auto; align-items: center; gap: 12px; justify-content: start; }
.${EDITOR_CLASS} .ql-dual-rail { position: relative; height: 22px; margin: 0 9px; }
.${EDITOR_CLASS} .ql-dual-track { position: absolute; top: 9px; left: 0; right: 0; height: 4px; border-radius: 4px; pointer-events: none;
  background: linear-gradient(to right, var(--dsw-alias-border-l4) var(--ql-a), var(--dsw-alias-brand-primary) var(--ql-a),
    var(--dsw-alias-brand-primary) var(--ql-b), var(--dsw-alias-border-l4) var(--ql-b)); }
.${EDITOR_CLASS} .ql-dual input[type="range"] { position: absolute; top: 0; left: -9px; width: calc(100% + 18px); height: 22px; margin: 0; padding: 0;
  border: 0; background: none; appearance: none; -webkit-appearance: none; pointer-events: none; }
.${EDITOR_CLASS} .ql-dual input[type="range"]::-webkit-slider-thumb { appearance: none; -webkit-appearance: none; width: 16px; height: 16px; border-radius: 50%;
  border: 2px solid var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-3, #fff); cursor: pointer; pointer-events: auto; }
.${EDITOR_CLASS} .ql-dual input[type="range"]::-moz-range-thumb { width: 12px; height: 12px; border-radius: 50%;
  border: 2px solid var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-3, #fff); cursor: pointer; pointer-events: auto; }
.${EDITOR_CLASS} .ql-dual input[type="range"]:focus-visible { outline: none; }
.${EDITOR_CLASS} .ql-dual input[type="range"]:focus-visible::-webkit-slider-thumb { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.${EDITOR_CLASS} .ql-dual input[type="range"]:disabled::-webkit-slider-thumb { cursor: default; opacity: 0.5; }
.${EDITOR_CLASS} .ql-dual output { font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.${EDITOR_CLASS} .ql-palettes { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; margin: 4px 0 8px; }
.${EDITOR_CLASS} .ql-palette { min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 8px;
  padding: 12px 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 16px;
  background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px;
  cursor: pointer; transition: background .12s, border-color .12s; }
.${EDITOR_CLASS} .ql-palette:hover { background: var(--dsw-alias-bg-layer-1); }
.${EDITOR_CLASS} .ql-palette[aria-pressed="true"] { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-1); }
.${EDITOR_CLASS} .ql-palette:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.${EDITOR_CLASS} .ql-palette:disabled { opacity: .5; cursor: default; }
.${EDITOR_CLASS} .ql-palette-preview { position: relative; display: grid; place-items: center; width: 48px; height: 48px;
  border-radius: 12px; background-size: cover; background-position: center; box-shadow: inset 0 0 0 1px #0000000d; }
.${EDITOR_CLASS} .ql-palette-plus { color: #637b90; font-size: 26px; line-height: 1; }
.${EDITOR_CLASS} .ql-palette-check { position: absolute; right: -5px; bottom: -3px; display: grid; place-items: center;
  width: 18px; height: 18px; border: 2px solid var(--dsw-alias-bg-layer-1); border-radius: 50%; corner-shape: round;
  background: var(--dsw-alias-brand-primary); color: #fff; font-size: 11px; font-weight: 600; }
.${EDITOR_CLASS} .ql-background-options { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;
  padding: 0 0 12px; border-bottom: 1px solid var(--dsw-alias-border-l2); }
@media (max-width: 600px) {
  .${EDITOR_CLASS} .ql-palettes { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
${SETTINGS_CSS}
`
