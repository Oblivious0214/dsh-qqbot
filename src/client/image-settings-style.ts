import { ACTION_DIALOG_CLASS } from './action-dialog.tsx'

export const IMAGE_SETTINGS_CSS = `
.dsh-qqbot-library [data-qqbot-image-settings] > fieldset { border: 0; margin: 0; min-inline-size: 0; gap: 0; }
.dsh-qqbot-library [data-qqbot-image-settings] .qq-section { padding: 10px 0; gap: 10px; }
.dsh-qqbot-library [data-qqbot-image-settings] .qq-image-master { padding: 0 0 10px; gap: var(--qq-settings-page-gap); }

/* 画图设置子页签 */
.dsh-qqbot-library [data-qqbot-image-settings] .qq-subtabs {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
  padding: 10px 0 8px; border-bottom: 1px solid var(--dsw-alias-border-l2);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-subtab {
  display: inline-flex; align-items: center; gap: 6px;
  min-height: 32px; padding: 4px 12px; border-radius: 8px;
  border: 1px solid transparent; background: transparent;
  color: var(--dsw-alias-label-secondary); font: inherit; font-size: 13px; line-height: 20px; font-weight: 500;
  cursor: pointer; transition: background .14s, border-color .14s, color .14s;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-subtab:hover:not(:disabled) {
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-subtab[aria-selected="true"] {
  background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l4);
  color: var(--dsw-alias-label-primary); font-weight: 600;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-subtab:disabled { opacity: .55; cursor: default; }
.dsh-qqbot-library [data-qqbot-image-settings] .qq-tab-badge {
  padding: 0 6px; border-radius: 999px; font-size: 11px; line-height: 16px;
  color: var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 13%, transparent);
}

.dsh-qqbot-library [data-qqbot-image-settings] .ql-group > summary > strong { flex: 0 1 auto; min-width: 0; overflow-wrap: anywhere; }
.dsh-qqbot-library [data-qqbot-image-settings] .ql-compact-fields { align-items: flex-start; gap: 8px 14px; }
.dsh-qqbot-library [data-qqbot-image-settings] .ql-compact-fields > .ql-field.ql-inline { flex-wrap: nowrap; max-width: 100%; gap: 6px; }
.dsh-qqbot-library [data-qqbot-image-settings] .ql-compact-fields > .ql-field.ql-inline > select { max-width: 100%; flex: none; }
.dsh-qqbot-library [data-qqbot-image-settings] .ql-compact-fields > .ql-field.ql-inline.qq-image-inline-field input:not([hidden]) {
  width: min(var(--qq-image-input-width, 210px), 100%);
  min-width: 0;
  box-sizing: border-box;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-image-url { --qq-image-input-width: 240px; }
.dsh-qqbot-library [data-qqbot-image-settings] .qq-image-model { --qq-image-input-width: 170px; }
.dsh-qqbot-library [data-qqbot-image-settings] .qq-style-tags-input { width: 100%; min-width: 0; box-sizing: border-box; }
.dsh-qqbot-library .qq-role-recipe-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dsh-qqbot-library .qq-role-recipe-field select { max-width: 100%; }
.dsh-qqbot-library .qq-role-recipe-actions { align-items: center; }
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-recipe-actions { flex-wrap: wrap; }
.dsh-qqbot-library [data-qqbot-image-settings] .ql-compact-fields input[type="number"],
.dsh-qqbot-library .qq-role-image .ql-compact-fields input[type="number"] { width: 80px; }
.dsh-qqbot-library [data-qqbot-image-settings] .qq-image-dimensions { gap: 5px; }
.dsh-qqbot-library [data-qqbot-image-settings] .qq-image-dimensions > label { flex: none; flex-wrap: nowrap; gap: 4px; }
.dsh-qqbot-library [data-qqbot-image-settings] .qq-image-dimensions input[type="number"] { width: 68px; }
.dsh-qqbot-library [data-qqbot-image-settings] .ql-compact-fields > .qq-switch-row { min-height: 36px; }

/* 角色外观与 LoRA 工作室布局 */
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-image {
  min-width: 0;
  overflow-wrap: anywhere;
  gap: 10px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-image-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 14px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-image-title-wrap {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 10px;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-image h3 { margin: 0; }
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-summary-pills {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-meta-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l2);
  white-space: nowrap;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-meta-pill.is-brand {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
  border-color: var(--dsw-alias-border-l4);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-meta-pill.is-role {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-3);
  max-width: 160px;
}

/* 角色切换条 */
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 32px;
  max-width: 100%;
  padding: 3px 10px 3px 5px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  cursor: pointer;
  transition: background .14s, border-color .14s, color .14s, box-shadow .14s;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-chip:hover:not(:disabled) {
  background: var(--dsw-alias-bg-layer-2);
  border-color: var(--dsw-alias-border-l4);
  color: var(--dsw-alias-label-primary);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-chip[aria-pressed="true"] {
  border-color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-3);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
  font-weight: 600;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-chip:disabled {
  opacity: .55;
  cursor: default;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-chip-avatar {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  object-fit: cover;
  flex: none;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-chip-initial {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-brand-primary);
  font-size: 12px;
  font-weight: 600;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-chip-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 140px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-chip-badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-chip-badge {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-2);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-chip-badge.is-brand {
  color: var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 13%, transparent);
}

/* 双栏 / 自适应单栏主工作区 */
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-workspace {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  align-items: start;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-workspace.is-single {
  grid-template-columns: minmax(0, 1fr);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-col {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 12px 14px;
  border-radius: 14px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-style-panel {
  gap: 12px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-panel-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-panel-title {
  margin: 0;
  font-size: 14px;
  line-height: 22px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-subsection {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding-top: 10px;
  border-top: 1px solid var(--dsw-alias-border-l2);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-subhead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-subtitle {
  margin: 0;
  font-size: 13px;
  line-height: 20px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-base-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-base-row > select {
  flex: 1 1 160px;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-base-row > button {
  flex: none;
  min-height: 36px;
  font-size: 14px;
  line-height: 22px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-style-lora-empty {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px dashed var(--dsw-alias-border-l4);
  background: var(--dsw-alias-bg-layer-3);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-style-lora-empty > button {
  min-height: 32px;
  font-size: 13px;
  line-height: 20px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-sync-footer {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding-top: 10px;
  border-top: 1px solid var(--dsw-alias-border-l2);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-char-count {
  font-variant-numeric: tabular-nums;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-workspace .qq-role-panel.qq-role-appearance-panel textarea.qq-appearance-input {
  min-height: 132px;
  line-height: 21px;
  font-family: inherit;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-panel-actions {
  gap: 8px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-lora-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

/* 已绑定 LoRA 卡片 */
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-bound-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-3);
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-bound-card.is-disabled {
  opacity: .76;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-bound-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-bound-head .qq-lora-toggle {
  align-items: flex-start;
  gap: 8px;
  flex: 1;
  min-width: 0;
  cursor: pointer;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-bound-head .qq-lora-toggle input[type="checkbox"] {
  margin-top: 3px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-title-stack {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-name {
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-submeta {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-card-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-card-actions > button {
  min-height: 28px;
  padding-inline: 10px;
  font-size: 13px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-unbind {
  color: var(--dsw-alias-label-secondary);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-unbind:hover:not(:disabled) {
  color: var(--dsw-alias-state-warn-label);
  --dsh-button-outline-color: color-mix(in srgb, var(--dsw-alias-state-warn-label) 34%, var(--dsw-alias-border-l3));
  background: color-mix(in srgb, var(--dsw-alias-state-warn-label) 8%, transparent);
}

/* 强度滑块与数值 */
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-strength-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 14px;
  padding-top: 2px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-strength-control {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-strength-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-strength-label {
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
  white-space: nowrap;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-strength-input-wrap {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-bound-card .qq-strength-control .qq-strength-input-wrap input[type="number"] {
  width: 66px;
  min-height: 28px;
  padding: 2px 6px;
  font-size: 13px;
  line-height: 20px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-strength-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  min-height: 26px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-strength-clear:hover:not(:disabled) {
  color: var(--dsw-alias-label-primary);
  border-color: var(--dsw-alias-border-l4);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-strength-range {
  width: 100%;
  margin: 0;
  cursor: pointer;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-strength-range.is-default {
  opacity: .55;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-strength-warn {
  font-size: 12px;
  line-height: 18px;
}

/* 触发词行 */
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-triggers {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-workspace .qq-lora-bound-card .qq-lora-triggers input {
  width: 100%;
  max-width: none;
  min-height: 32px;
  padding: 5px 10px;
  font-size: 13px;
  line-height: 20px;
}

/* 空状态卡 */
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-empty-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 8px;
  padding: 16px 14px;
  border-radius: 12px;
  border: 1px dashed var(--dsw-alias-border-l4);
  background: var(--dsw-alias-bg-layer-3);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-empty-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-brand-primary);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-empty-title {
  font-size: 13px;
  line-height: 20px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}

/* 提示词与改写：左目录 + 右编辑区（无嵌套折叠） */
.dsh-qqbot-library [data-qqbot-image-settings] .qq-prompt-workspace {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-prompt-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-prompt-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  min-height: 34px;
  padding: 6px 10px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 13px;
  line-height: 18px;
  text-align: left;
  cursor: pointer;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-prompt-item:hover {
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-prompt-item[aria-selected="true"] {
  background: var(--dsw-alias-bg-layer-2);
  border-color: var(--dsw-alias-border-l4);
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-prompt-item-title {
  min-width: 0;
  overflow-wrap: anywhere;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-prompt-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-prompt-editor-head {
  font-size: 14px;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
}

/* 内联提示条与状态栏 */
.dsh-qqbot-library [data-qqbot-image-settings] .qq-inline-callout {
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  font-size: 12px;
  line-height: 18px;
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-inline-callout.is-warn {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-label) 10%, transparent);
}
.dsh-qqbot-library [data-qqbot-image-settings] .qq-role-status-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}

/* 独立搜索弹窗（portaled 到 document.body） */
[role="dialog"].${ACTION_DIALOG_CLASS}.qq-model-search-dialog {
  width: min(640px, 100%);
  max-height: min(680px, 90vh);
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qa-message {
  white-space: normal;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-model-search-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-lora-search-input-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-lora-search-input-row > input {
  flex: 1;
  min-width: 0;
  max-width: none;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-search-meta-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 10px;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-civitai-link {
  display: inline-flex;
  align-items: center;
  min-height: 28px;
  padding: 2px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  text-decoration: none;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-civitai-link:hover {
  background: var(--dsw-alias-bg-layer-2);
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-lora-result-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 360px;
  overflow-y: auto;
  padding-right: 2px;
  scrollbar-width: thin;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-lora-candidate-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
  min-width: 0;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-lora-candidate-row.is-selected {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 42%, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, var(--dsw-alias-bg-layer-1));
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-model-thumbnail {
  box-sizing: border-box;
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  flex: none;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-model-thumbnail img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-lora-candidate-info {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-lora-candidate-title {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 8px;
  min-width: 0;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-lora-candidate-title > strong {
  font-size: 13px;
  line-height: 20px;
  overflow-wrap: anywhere;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-lora-submeta,
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-lora-candidate-triggers {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-lora-candidate-action {
  flex: none;
  min-height: 30px;
  font-size: 13px;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-search-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-search-error > button { flex: none; }
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .ql-note {
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-secondary);
}
.${ACTION_DIALOG_CLASS}.qq-model-search-dialog .ql-warn {
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-state-warn-label);
}

@media (max-width: 760px) {
  .dsh-qqbot-library [data-qqbot-image-settings] .qq-role-workspace,
  .dsh-qqbot-library [data-qqbot-image-settings] .qq-prompt-workspace {
    grid-template-columns: minmax(0, 1fr);
  }
  .dsh-qqbot-library [data-qqbot-image-settings] .qq-prompt-list {
    flex-direction: row;
    flex-wrap: wrap;
    gap: 6px;
  }
  .dsh-qqbot-library [data-qqbot-image-settings] .qq-prompt-item {
    width: auto;
  }
  .dsh-qqbot-library [data-qqbot-image-settings] .qq-role-workspace .qq-role-panel.qq-role-appearance-panel textarea.qq-appearance-input {
    min-height: 112px;
  }
}
@media (max-width: 600px) {
  .dsh-qqbot-library [data-qqbot-image-settings] .ql-compact-fields > .ql-field.ql-inline { flex-wrap: wrap; }
  .dsh-qqbot-library [data-qqbot-image-settings] .qq-role-panel { padding: 12px; }
  .dsh-qqbot-library [data-qqbot-image-settings] .qq-role-base-row { flex-wrap: wrap; }
  .dsh-qqbot-library [data-qqbot-image-settings] .qq-lora-strength-grid { grid-template-columns: minmax(0, 1fr); }
  .${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-lora-candidate-row {
    display: grid;
    grid-template-columns: 52px minmax(0, 1fr);
  }
  .${ACTION_DIALOG_CLASS}.qq-model-search-dialog .qq-lora-candidate-action {
    grid-column: 2;
    justify-self: start;
  }
}
`
