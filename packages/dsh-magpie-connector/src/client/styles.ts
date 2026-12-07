/**
 * One scoped stylesheet for the settings section, the speed control and the
 * sidebar usage card. Colours come only from `--dsw-alias-*` theme tokens (they
 * flip under the shell's dark theme); geometry follows the official chrome.
 */
import { birdSvg } from './bird-svg.js'

const imageIconSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="#000" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><rect x="2.3" y="3.3" width="11.4" height="9.4" rx="2.2"/><circle cx="6.1" cy="6.9" r="1.05" fill="#000" stroke="none"/><path d="M3.1 11.6 6.3 8.4l1.4 1.3 2.1-2.1 2.8 2.9"/></svg>'

const imageMask = `-webkit-mask-image:url("data:image/svg+xml,${encodeURIComponent(imageIconSvg)}");mask-image:url("data:image/svg+xml,${encodeURIComponent(imageIconSvg)}");-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center;-webkit-mask-size:contain;mask-size:contain`

const birdMask = `-webkit-mask-image:url("data:image/svg+xml,${encodeURIComponent(birdSvg)}");mask-image:url("data:image/svg+xml,${encodeURIComponent(birdSvg)}");-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center;-webkit-mask-size:contain;mask-size:contain`

export const settingsCss = `
.dmg-settings{display:flex;flex-direction:column;gap:16px;max-width:620px;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary);min-width:0}
.dmg-settings h3{margin:0;font-size:14px;line-height:22px;font-weight:500}
.dmg-settings h4{margin:0;font-size:13px;line-height:20px;font-weight:500}
.dmg-settings p{margin:0}
.dmg-intro,.dmg-hint,.dmg-meta{color:var(--dsw-alias-label-tertiary);font-size:12px;overflow-wrap:anywhere}
.dmg-panel{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l4));border-radius:16px;background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2))}
.dmg-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dmg-head{display:flex;align-items:center;gap:8px;justify-content:space-between}
.dmg-field{display:flex;flex-direction:column;gap:4px}
.dmg-field>span{color:var(--dsw-alias-label-secondary);font-size:12px}
.dmg-input,.dmg-select{box-sizing:border-box;min-width:0;height:32px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit}
.dmg-select{height:26px;padding:0 6px;font-size:12px}
.dmg-input:focus-visible,.dmg-select:focus-visible,.dmg-button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.dmg-button{height:26px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.dmg-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dmg-button:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}
.dmg-error{color:var(--dsw-alias-state-error-primary);font-size:12px;overflow-wrap:anywhere;white-space:pre-wrap}
.dmg-ok{color:var(--dsw-alias-label-secondary);font-size:12px}
.dmg-usage{display:flex;flex-direction:column;gap:6px}
.dmg-advanced>summary{cursor:pointer;color:var(--dsw-alias-label-secondary);font-size:12px}
.dmg-advanced-body{display:flex;flex-direction:column;gap:10px;margin-top:10px;padding-left:10px;border-left:.5px solid var(--dsw-alias-border-l2)}
.dmg-cards{display:flex;flex-direction:column;gap:8px}
.dmg-card{display:flex;flex-direction:column;gap:6px;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l2);border-radius:12px}
.dmg-card-title{display:flex;align-items:center;gap:8px;min-width:0}
.dmg-card-title>strong{font-weight:500;overflow-wrap:anywhere}
.dmg-card-title>.dmg-button{margin-left:auto}
.dmg-facts{display:flex;flex-wrap:wrap;gap:2px 12px;color:var(--dsw-alias-label-tertiary);font-size:12px}
.dmg-facts>span>b{font-weight:400;color:var(--dsw-alias-label-secondary)}
.dmg-window{display:flex;flex-direction:column;gap:3px}
.dmg-window-line{display:flex;justify-content:space-between;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dmg-window-line time{color:var(--dsw-alias-label-tertiary)}
.dmg-track{height:6px;border-radius:3px;overflow:hidden;background:var(--dsw-alias-border-l2)}
.dmg-fill{height:100%;background:var(--dsw-alias-state-business-primary);border-radius:3px}
.dmg-fill[data-level=warn]{background:var(--dsw-alias-state-warn-primary)}
.dmg-fill[data-level=high]{background:var(--dsw-alias-state-error-primary)}
.dmg-resets{font-size:12px;color:var(--dsw-alias-label-tertiary)}
.dmg-resets>summary{display:flex;align-items:center;gap:6px;cursor:pointer;list-style:none;color:var(--dsw-alias-label-secondary)}
.dmg-resets>summary::-webkit-details-marker{display:none}
.dmg-resets>summary:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px;border-radius:8px}
.dmg-reset-chevron-slot{display:inline-flex;flex:none;width:12px;height:12px;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary);transition:transform 100ms ease}
.dmg-resets[open]>summary .dmg-reset-chevron-slot{transform:rotate(90deg)}
.dmg-resets-count{margin-left:auto;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.dmg-reset-items{display:flex;flex-direction:column;gap:2px;margin-top:6px;padding-left:18px}
.dmg-reset-item{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:28px;color:var(--dsw-alias-label-tertiary)}
.dmg-reset-kind{display:inline-flex;align-items:center;gap:8px;flex:none;color:var(--dsw-alias-label-secondary)}
.dmg-reset-when{margin-left:auto;text-align:right}
.dmg-reset-use{height:22px;min-height:22px;padding:0 7px;border:.5px solid var(--dsw-alias-border-l4);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1;cursor:pointer;white-space:nowrap}
.dmg-reset-use:hover[data-ready]{background:var(--dsw-alias-interactive-bg-hover)}
.dmg-reset-use[aria-disabled=true]{opacity:.4;cursor:not-allowed}
.dmg-reset-use:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.dmg-reset-item time{color:var(--dsw-alias-label-tertiary)}
.dmg-warn{color:var(--dsw-alias-state-warn-primary);font-size:12px;overflow-wrap:anywhere}
.dmg-modal-backdrop{position:fixed;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--dsw-alias-bg-mask-1,#0006)}
.dmg-modal{position:static;display:flex;flex-direction:column;gap:8px;max-width:420px;width:100%;padding:16px 18px;border:.5px solid var(--dsw-alias-border-l4);border-radius:16px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5}
.dmg-modal h3{margin:0;font-size:14px;font-weight:500}
.dmg-check-list{display:flex;flex-direction:column;gap:4px}
.dmg-check-row{display:flex;align-items:flex-start;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dmg-check-row input{margin:2px 0 0}
.dmg-models{display:flex;flex-direction:column}
.dmg-model{display:flex;align-items:center;gap:8px;padding:6px 0;border-top:.5px solid var(--dsw-alias-border-l2)}
.dmg-model label.dmg-model-name{display:flex;align-items:center;gap:6px;min-width:0;flex:1}
.dmg-model label.dmg-model-name>span{overflow-wrap:anywhere}
/* The per-model image switch: a 22px icon chip that sits next to the effort select. */
.dmg-image{position:relative;display:inline-flex;align-items:center;justify-content:center;flex:none;border-radius:6px;cursor:pointer}
.dmg-image input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.dmg-image-glyph{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:6px;color:var(--dsw-alias-label-dimmed);transition:background-color .12s ease,color .12s ease}
.dmg-image-icon{width:15px;height:15px;background-color:currentColor;${imageMask}}
.dmg-image:hover input:not(:disabled)+.dmg-image-glyph{background:var(--dsw-alias-interactive-bg-hover)}
.dmg-image input:checked+.dmg-image-glyph{color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent)}
.dmg-image input:focus-visible+.dmg-image-glyph{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.dmg-image input:disabled+.dmg-image-glyph{opacity:.45}
.dmg-model code{font-size:11px;color:var(--dsw-alias-label-tertiary)}
.dmg-info{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;border:.5px solid var(--dsw-alias-border-l3);color:var(--dsw-alias-label-tertiary);font-size:11px;cursor:default}
.dmg-card-title>h3{margin:0}
.dmg-ig-status{font-size:12px;padding:1px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.dmg-ig-status[data-tone=ok]{color:var(--dsw-alias-state-success-primary)}
.dmg-ig-status[data-tone=error]{color:var(--dsw-alias-state-error-primary)}
.dmg-ig-fields{display:grid;grid-template-columns:max-content minmax(0,1fr) max-content;align-items:center;gap:6px 12px}
.dmg-ig-label{color:var(--dsw-alias-label-tertiary);font-size:12px;white-space:nowrap}
.dmg-ig-value{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px}
.dmg-ig-value>code{font-family:var(--dsw-font-mono,ui-monospace,monospace)}
.dmg-ig-mask{letter-spacing:2px;color:var(--dsw-alias-label-tertiary)}
.dmg-lines{display:flex;flex-direction:column;gap:8px}
.dmg-line{border:.5px solid var(--dsw-alias-border-l2);border-radius:12px;padding:6px 8px 6px 6px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-layer-1)}
.dmg-line-head{display:flex;align-items:center;gap:8px;min-width:0}
.dmg-line-toggle{flex:1;display:flex;align-items:center;gap:8px;min-width:0;margin:0;padding:2px 4px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.dmg-line-toggle:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dmg-line-toggle:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.dmg-chevron{display:inline-flex;flex:none;width:16px;height:16px;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary);transition:transform 100ms ease}
.dmg-line[data-expanded=true] .dmg-chevron{transform:rotate(90deg)}
.dmg-line-index{font-weight:500;white-space:nowrap}
.dmg-line-title{color:var(--dsw-alias-label-tertiary);font-size:12px;overflow-wrap:anywhere;min-width:0;flex:1}
.dmg-active{width:4px;height:4px;flex:none;background:var(--dmg-active,#22c55e)}
.dmg-line-actions{display:flex;gap:2px;flex:none;margin-left:auto}
.dmg-icon-button{width:24px;height:24px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.dmg-icon-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.dmg-icon-button:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.dmg-icon-button:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}
.dmg-icon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px}
.dmg-latency{display:inline-flex;align-items:center;gap:4px;flex:none;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.dmg-latency[data-latency-state=failed]{color:var(--dsw-alias-label-dimmed)}
.dmg-bars{display:inline-flex;align-items:flex-end;gap:2px;height:11px}
.dmg-bars i{display:block;width:3px;border-radius:1px;background:var(--dsw-alias-border-l3);height:4px}
.dmg-bars i:nth-child(2){height:6px}
.dmg-bars i:nth-child(3){height:8px}
.dmg-bars i:nth-child(4){height:10px}
.dmg-bars i[data-on=true]{background:var(--dsw-alias-state-success-primary)}
.dmg-bars[data-level="2"] i[data-on=true],.dmg-bars[data-level="1"] i[data-on=true]{background:var(--dsw-alias-state-warn-primary)}
.dmg-bars[data-level="0"] i[data-on=true]{background:var(--dsw-alias-label-dimmed)}
.dmg-latency-text{white-space:nowrap;min-width:0}
.dmg-unset{padding:0 6px;border:.5px solid var(--dsw-alias-border-l3);border-radius:8px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:18px;white-space:nowrap}
.dmg-check{display:flex;flex-direction:column;gap:6px;padding-top:4px;border-top:.5px dashed var(--dsw-alias-border-l2)}
.dmg-check-line{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dmg-check-line[data-check-kind=ok]{color:var(--dsw-alias-label-primary)}
.dmg-check-models>summary{cursor:pointer;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dmg-check-models p{margin:4px 0 0;overflow-wrap:anywhere}
.dmg-line-body{display:flex;flex-direction:column;gap:10px;padding:2px 4px 2px 10px;border-left:.5px solid var(--dsw-alias-border-l2)}
.dmg-speed{position:relative;display:inline-flex}
.dmg-speed-trigger{border:.5px solid var(--dsw-alias-border-l3);border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;padding:2px 8px;cursor:pointer;white-space:nowrap}
.dmg-speed-trigger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dmg-speed-menu{position:absolute;bottom:100%;right:0;margin-bottom:4px;min-width:180px;padding:4px;z-index:20;display:flex;flex-direction:column;gap:2px;border-radius:16px;background:var(--dsw-alias-bg-layer-2);box-shadow:0 8px 28px var(--dsw-alias-bg-mask-1,#0003)}
.dmg-speed-item{display:flex;align-items:flex-start;gap:6px;width:100%;border:none;border-radius:8px;background:transparent;padding:6px 8px;cursor:pointer;font:inherit;text-align:left;color:var(--dsw-alias-label-primary)}
.dmg-speed-item:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dmg-speed-item>span:first-child{width:14px;flex:none;font-size:12px}
.dmg-speed-item small{display:block;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}

/* ── sidebar usage card (sidebar.footer.action) ─────────────────────────── */
.dmg-sidebar{flex:1;min-width:0;display:flex;flex-direction:column}
.dmg-sidebar-card{position:relative;margin:0 2px 6px;padding:6px 9px 4px;border:0;border-radius:12px;background:var(--dsw-alias-bg-layer-2);box-shadow:0 1px 2px #0000000f,0 4px 14px #0000000d;display:flex;flex-direction:column;min-width:0}
[data-ds-dark-theme] .dmg-sidebar-card{box-shadow:0 1px 2px #00000033,0 4px 14px #0000002e}
.dmg-sidebar-head{display:flex;align-items:center;gap:5px;height:22px;flex:none;min-width:0;cursor:pointer}
.dmg-sidebar-bird{flex:none;width:15px;height:15px;background-color:var(--dsw-alias-label-secondary);${birdMask}}
.dmg-sidebar-title{font-size:12px;font-weight:500;color:var(--dsw-alias-label-primary);white-space:nowrap}
.dmg-sidebar-fresh{margin-left:auto;font-size:10px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap}
.dmg-sidebar-icon{width:18px;height:18px;flex:none;border:0;border-radius:5px;padding:0;background:transparent;color:var(--dsw-alias-label-tertiary);display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
.dmg-sidebar-icon:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.dmg-sidebar-icon:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}
.dmg-sidebar-icon:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.dmg-sidebar-icon svg{width:12px;height:12px}
.dmg-sidebar-chevron{transition:transform .15s ease}
.dmg-sidebar-chevron.is-open{transform:rotate(180deg)}
.dmg-sidebar-body{max-height:320px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none;-ms-overflow-style:none;margin-top:2px}
.dmg-sidebar-body.is-scroll{-webkit-mask-image:linear-gradient(to bottom,#000 calc(100% - 6px),rgba(0,0,0,.6));mask-image:linear-gradient(to bottom,#000 calc(100% - 6px),rgba(0,0,0,.6))}
.dmg-sidebar-body::-webkit-scrollbar{display:none;width:0;height:0}
.dmg-sidebar-row{padding:2px 0 3px;min-width:0}
.dmg-sidebar-row-line{display:flex;align-items:baseline;gap:5px;min-width:0}
.dmg-sidebar-label{display:flex;align-items:baseline;gap:2px;flex:1;min-width:0;overflow:hidden}
.dmg-sidebar-name{flex:0 1 auto;min-width:0;font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dmg-sidebar-window{flex:none;font-size:10px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.dmg-sidebar-expiry{flex:none;font-size:10px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap}
.dmg-sidebar-expiry.is-unknown{color:var(--dsw-alias-label-dimmed)}
.dmg-sidebar-row.is-multi{padding:4px 0 5px}
.dmg-sidebar-account{flex:0 1 auto;min-width:0;font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dmg-sidebar-plan{flex:none;margin-left:4px;font-size:10px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.dmg-sidebar-group{padding:2px 0}
.dmg-sidebar-group+.dmg-sidebar-row,.dmg-sidebar-row+.dmg-sidebar-group,.dmg-sidebar-group+.dmg-sidebar-group{margin-top:4px}
.dmg-sidebar-group-title{display:flex;align-items:baseline;gap:6px;min-width:0;font-size:12px;color:var(--dsw-alias-label-primary)}
.dmg-sidebar-group-label{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dmg-sidebar-count{flex:none;font-size:10px;color:var(--dsw-alias-label-tertiary)}
.dmg-sidebar-group>.dmg-sidebar-row{padding-left:8px}
.dmg-sidebar-account-line{display:flex;align-items:baseline;min-width:0}
.dmg-sidebar-account-line+.dmg-sidebar-row-line{margin-top:1px}
.dmg-sidebar-group-name{display:flex;align-items:baseline;min-width:0;font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dmg-sidebar-win-row{display:flex;align-items:baseline;gap:5px;min-width:0;margin-top:3px}
.dmg-sidebar-win-label{flex:1;min-width:0;font-size:10.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dmg-sidebar-row.is-multi .dmg-sidebar-bar{margin-top:2px}
.dmg-sidebar-pct{flex:none;min-width:36px;text-align:right;font-size:11.5px;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.dmg-sidebar-pct[data-level=warn]{color:var(--dsw-alias-state-warn-label)}
.dmg-sidebar-pct[data-level=high]{color:var(--dsw-alias-state-error-primary)}
.dmg-sidebar-bar{height:3px;border-radius:2px;overflow:hidden;background:var(--dsw-alias-border-l2);margin-top:3px}
.dmg-sidebar-bar>i{display:block;height:100%;border-radius:2px;background:var(--dsw-alias-state-business-primary)}
.dmg-sidebar-bar>i[data-level=warn]{background:var(--dsw-alias-state-warn-primary)}
.dmg-sidebar-bar>i[data-level=high]{background:var(--dsw-alias-state-error-primary)}
.dmg-sidebar-row-error{margin:2px 0 0;font-size:10.5px;line-height:15px;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}
.dmg-sidebar-more{flex:none;height:16px;display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary)}
.dmg-sidebar-more.is-hidden{visibility:hidden}
.dmg-sidebar-more svg{width:12px;height:12px}
.dmg-sidebar-status{margin:2px 0 4px;font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
.dmg-sidebar-rule{border-top:.5px solid var(--dsw-alias-border-l2);margin:4px 0 6px;flex:none}
.dmg-sidebar-detail{max-height:min(60vh,520px);overflow-y:auto;overscroll-behavior:contain;margin-top:6px;scrollbar-width:none;-ms-overflow-style:none}
.dmg-sidebar-detail::-webkit-scrollbar{display:none;width:0;height:0}
.dmg-sidebar-prov+ .dmg-sidebar-prov,.dmg-sidebar-group+.dmg-sidebar-prov,.dmg-sidebar-prov+.dmg-sidebar-group,.dmg-sidebar-group:has(>.dmg-sidebar-prov)+.dmg-sidebar-group{border-top:.5px solid var(--dsw-alias-border-l2);margin-top:6px;padding-top:6px}
.dmg-sidebar-prov-head{display:block;min-width:0}
.dmg-sidebar-prov-head strong{display:block;font-weight:500;font-size:12.5px;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dmg-sidebar-meta{display:block;margin-top:1px;font-size:10px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dmg-sidebar-win{margin-top:5px}
.dmg-sidebar-win-line{display:flex;align-items:baseline;gap:6px;min-width:0;font-size:10.5px}
.dmg-sidebar-win-name{min-width:0;font-size:10.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dmg-sidebar-reset{margin-left:auto;flex:none;font-size:10px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap}
.dmg-sidebar-foot{margin-top:4px;display:flex;flex-wrap:wrap;gap:2px 8px;font-size:10px;color:var(--dsw-alias-label-tertiary)}
.dmg-sidebar-foot b{font-weight:400;color:var(--dsw-alias-label-secondary)}
.dmg-sidebar-error{margin:3px 0 0;font-size:10.5px;line-height:15px;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}
.dmg-sidebar-rail{width:36px;height:36px;flex:none;border:0;border-radius:var(--dsw-radius-md,12px);background:transparent;color:var(--dsw-alias-label-secondary);display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
.dmg-sidebar-rail.is-inline{margin:4px 2px}
.dmg-sidebar-rail.is-inline .dmg-sidebar-bird{width:18px;height:18px}
.dmg-sidebar-rail:hover,.dmg-sidebar-rail[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dmg-sidebar-rail:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.dmg-sidebar-rail .dmg-sidebar-bird{width:18px;height:18px;background-color:var(--dsw-alias-label-primary)}
.dmg-sidebar-popover{position:fixed;z-index:1100;box-sizing:border-box;max-height:min(62vh,560px);overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none;-ms-overflow-style:none;background:var(--dsw-specific-menu);border:0;border-radius:16px;box-shadow:0 6px 24px #00000033,0 2px 8px #0000001a;padding:12px 14px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);backdrop-filter:blur(20px)}
[data-ds-dark-theme] .dmg-sidebar-popover{box-shadow:0 10px 34px #00000080,0 2px 10px #0000004d}
.dmg-sidebar-popover::-webkit-scrollbar{display:none;width:0;height:0}
/* settings page: the sidebar preference switch */
.dmg-switch-row{display:flex;align-items:flex-start;gap:12px;padding-top:2px}
.dmg-switch-row>span{flex:1;min-width:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}
.dmg-switch{flex:none;width:36px;height:20px;margin-top:1px;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-border-l4);display:inline-flex;align-items:center;cursor:pointer}
.dmg-switch[aria-checked=true]{background:var(--dsw-alias-state-business-primary);justify-content:flex-end}
.dmg-switch:disabled{cursor:default;opacity:.6}
.dmg-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.dmg-switch>i{display:block;width:16px;height:16px;border-radius:999px;background:#fff}
.dmg-switch-hint{margin:6px 0 0;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-tertiary)}
.dmg-refresh-row{display:flex;align-items:center;gap:12px;margin-top:12px;font-size:13px;color:var(--dsw-alias-label-primary)}
.dmg-refresh-row>span:first-child{flex:1;min-width:0}
.dmg-refresh-control{display:inline-flex;align-items:center;gap:6px}
.dmg-refresh-input{width:64px;height:28px;box-sizing:border-box;padding:0 8px;border:1px solid var(--dsw-alias-border-l3);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-variant-numeric:tabular-nums}
.dmg-refresh-input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.dmg-refresh-input:disabled{opacity:.6}
.dmg-refresh-unit{font-size:12px;color:var(--dsw-alias-label-tertiary)}
`


/** Marker on the document-level stylesheet so a re-apply can find it again. */
export const STYLE_ATTR = 'data-dmg-magpie-styles'

/**
 * Add the plugin stylesheet to `document.head` once and return it.
 *
 * The styles must not live inside a component: the settings section, the wide
 * sidebar card and the rail popover are three different slot/portal trees, and a
 * slot remount or a client-plugin reload that drops one of those subtrees used
 * to take the `<style>` element with it — leaving the card as raw text (the
 * classic "unstyled after a rebuild/restart" symptom). Document-level injection
 * with a marker keeps the sheet independent of any mount lifecycle.
 */
export function ensureStyles(): HTMLStyleElement | null {
  if (typeof document === 'undefined' || document.head === null) return null
  const existing = document.head.querySelector<HTMLStyleElement>(`style[${STYLE_ATTR}]`)
  if (existing !== null) return existing
  const element = document.createElement('style')
  element.setAttribute(STYLE_ATTR, '')
  element.textContent = settingsCss
  document.head.append(element)
  return element
}
