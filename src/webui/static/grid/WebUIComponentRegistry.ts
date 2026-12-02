/**
 * @fileoverview Metadata and template registry for WebUI GridStack components.
 *
 * Exposes component definitions, default layout configuration, and HTML
 * templates for each panel rendered inside the browser WebUI. The registry
 * keeps component information centralized so layout logic and persistence can
 * look up defaults, while the Grid manager can instantiate panel content
 * without duplicating markup definitions throughout the application.
 */

import type {
  WebUIComponentDefinition,
  WebUIComponentLayout,
  WebUIComponentLayoutMap,
  WebUIComponentTemplate,
  WebUIGridLayout,
} from './types.js';

const DEFAULT_LAYOUT_VERSION = 2;

const COMPONENT_DEFINITIONS: Record<string, WebUIComponentDefinition> = {
  camera: {
    id: 'camera',
    displayName: 'Camera View',
    defaultSize: { w: 5, h: 4 },
    minSize: { w: 2, h: 2 },
    defaultPosition: { x: 0, y: 3 },
  },
  controls: {
    id: 'controls',
    displayName: 'Controls',
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 2, h: 2 },
    defaultPosition: { x: 5, y: 3 },
  },
  'model-preview': {
    id: 'model-preview',
    displayName: 'Model Preview',
    defaultSize: { w: 3, h: 2 },
    minSize: { w: 2, h: 2 },
    defaultPosition: { x: 9, y: 3 },
  },
  'printer-state': {
    id: 'printer-state',
    displayName: 'Printer State',
    defaultSize: { w: 3, h: 2 },
    minSize: { w: 2, h: 2 },
    defaultPosition: { x: 9, y: 5 },
  },
  'temp-control': {
    id: 'temp-control',
    displayName: 'Temperature Control',
    defaultSize: { w: 3, h: 3 },
    minSize: { w: 2, h: 2 },
    defaultPosition: { x: 9, y: 0 },
  },
  'creator5-temperature': {
    id: 'creator5-temperature',
    displayName: 'Temperature (Multi-tool)',
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 2, h: 3 },
    defaultPosition: { x: 8, y: 7 },
  },
    'job-progress': {
    id: 'job-progress',
    displayName: 'Job Progress',
    defaultSize: { w: 5, h: 3 },
    minSize: { w: 2, h: 2 },
    defaultPosition: { x: 0, y: 0 },
  },
  'job-details': {
    id: 'job-details',
    displayName: 'Job Details',
    defaultSize: { w: 4, h: 3 },
    minSize: { w: 2, h: 2 },
    defaultPosition: { x: 5, y: 0 },
  },
  'spoolman-tracker': {
    id: 'spoolman-tracker',
    displayName: 'Spoolman Tracker',
    defaultSize: { w: 5, h: 2 },
    minSize: { w: 2, h: 2 },
    defaultPosition: { x: 3, y: 7 },
  },
  'ifs-station': {
    id: 'ifs-station',
    displayName: 'Material Station',
    defaultSize: { w: 8, h: 4 },
    minSize: { w: 2, h: 2 },
    defaultPosition: { x: 0, y: 9 },
  },
};

const COMPONENT_TEMPLATES: Record<string, WebUIComponentTemplate> = {
  camera: {
    id: 'camera',
    html: `
      <div class="panel panel-camera" id="camera-panel">
        <div class="panel-header camera-panel-header">
          <span>Camera</span>
          <div class="camera-panel-actions">
            <button class="secondary-btn camera-play-toggle" type="button" data-camera-play-toggle aria-label="Pause camera">Pause</button>
            <button class="secondary-btn camera-expand" type="button" data-camera-expand aria-haspopup="dialog" aria-controls="camera-dialog">Full screen</button>
          </div>
        </div>
        <div class="panel-content camera-panel-content" id="camera-container">
          <div id="camera-placeholder" class="no-camera">Camera Unavailable</div>
          <div id="camera-fps-overlay" class="camera-fps-overlay hidden">-- FPS</div>
        </div>
      </div>
    `,
  },
  controls: {
    id: 'controls',
    html: `
      <div class="panel" id="control-grid">
        <div class="panel-header">Controls</div>
        <div class="panel-content">
          <div class="control-status-line hidden" id="led-status-row">
            LED status: <span id="led-status" class="status-pill">Unknown</span>
          </div>
          <div class="btn-row">
            <button id="btn-led-on" class="control-btn">LED On</button>
            <button id="btn-clear-status" class="control-btn">Clear Status</button>
          </div>
          <div class="btn-row">
            <button id="btn-led-off" class="control-btn">LED Off</button>
            <button id="btn-home-axes" class="control-btn">Home Axes</button>
          </div>
          <div class="btn-row">
            <button id="btn-pause" class="control-btn">Pause</button>
            <button id="btn-resume" class="control-btn">Resume</button>
          </div>
          <div class="btn-row">
            <button id="btn-cancel" class="control-btn">Cancel Print</button>
            <button id="btn-start-recent" class="control-btn">Recent Files</button>
          </div>
          <div class="btn-row">
            <button id="btn-start-local" class="control-btn" aria-haspopup="dialog" aria-controls="file-modal">Printer files</button>
            <button id="btn-refresh" class="control-btn">Refresh Status</button>
          </div>
          <div class="btn-row">
            <button id="btn-upload-job" class="control-btn">Upload Job</button>
          </div>
          <div class="filtration-tvoc-block hidden" id="filtration-tvoc-block">
            <div class="filtration-section" id="filtration-section">
              <div class="status-title">Filtration: <span id="filtration-status">Off</span></div>
              <div class="btn-row filtration-control-row" id="filtration-controls-row">
                <span class="control-row-label">Filtration</span>
                <button id="btn-external-filtration" class="filtration-btn">External</button>
                <button id="btn-internal-filtration" class="filtration-btn">Internal</button>
                <button id="btn-no-filtration" class="filtration-btn">Off</button>
              </div>
            </div>
            <div class="tvoc-info hidden" id="tvoc-info">
              <div class="status-title">TVOC Level: <span id="tvoc-status">--</span></div>
            </div>
          </div>
        </div>
      </div>
    `,
  },
  'model-preview': {
    id: 'model-preview',
    html: `
      <div class="panel" id="model-preview-panel">
        <div class="panel-header">Model Preview</div>
        <div class="panel-content" id="model-preview">
          <div class="no-preview">No preview available</div>
        </div>
      </div>
    `,
  },
  'printer-state': {
    id: 'printer-state',
    html: `
      <div class="panel" id="printer-state-panel">
        <div class="panel-header">Printer State</div>
        <div class="panel-content">
          <div class="state-row">
            <span>Status:</span>
            <span id="printer-status">Unknown</span>
          </div>
          <div class="state-row">
            <span>Lifetime Print Time:</span>
            <span id="lifetime-print-time">--</span>
          </div>
          <div class="state-row">
            <span>Lifetime Filament:</span>
            <span id="lifetime-filament">--</span>
          </div>
          <div class="state-row">
            <span title="PLA at 1.75 mm">Lifetime Weight:</span>
            <span id="printer-lifetime-weight">--</span>
          </div>
          <div class="state-row">
            <span>Lifetime Days:</span>
            <span id="printer-lifetime-days">--</span>
          </div>
        </div>
      </div>
    `,
  },
  'temp-control': {
    id: 'temp-control',
    html: `
      <div class="panel" id="temp-control-panel">
        <div class="panel-header">Temperature Control</div>
        <div class="panel-content">
          <div class="temp-row">
            <div class="temp-reading"><span>Bed</span><strong id="bed-temp">--°C / --°C</strong></div>
            <div class="temp-buttons">
              <button id="btn-bed-set" class="temp-btn">Set</button>
              <button id="btn-bed-off" class="temp-btn">Off</button>
            </div>
          </div>
          <div class="temp-row">
            <div class="temp-reading"><span>Nozzle</span><strong id="extruder-temp">--°C / --°C</strong></div>
            <div class="temp-buttons">
              <button id="btn-extruder-set" class="temp-btn">Set</button>
              <button id="btn-extruder-off" class="temp-btn">Off</button>
            </div>
          </div>
        </div>
      </div>
    `,
  },
  'creator5-temperature': {
    id: 'creator5-temperature',
    html: `
      <div class="panel" id="creator5-temp-panel">
        <div class="panel-header">Temperature</div>
        <div class="panel-content">
          <div class="c5-temps-unavailable hidden" id="c5-temps-unavailable">
            Per-tool temperature control is not available for this printer.
          </div>
          <div class="c5-temps-body" id="c5-temps-body">
            <div class="c5-tool-grid" id="c5-tool-grid"></div>
            <div class="temp-row">
              <span>Bed: <span id="c5-bed-temp">--°C / --°C</span></span>
              <div class="temp-buttons">
                <button class="temp-btn" data-c5-action="set" data-heater="bed">Set</button>
                <button class="temp-btn" data-c5-action="off" data-heater="bed">Off</button>
              </div>
            </div>
            <div class="temp-row hidden" id="c5-chamber-row">
              <span>Chamber: <span id="c5-chamber-temp">--°C / --°C</span></span>
              <div class="temp-buttons">
                <button class="temp-btn" data-c5-action="set" data-heater="chamber">Set</button>
                <button class="temp-btn" data-c5-action="off" data-heater="chamber">Off</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `,
  },
    'job-progress': {
    id: 'job-progress',
    html: `
      <div class="panel" id="job-progress-panel">
        <div class="panel-header">Job Progress</div>
        <div class="panel-content">
          <div class="job-row">
            <span id="current-job">No active job</span>
          </div>
          <div class="progress-row">
            <span>Print completion</span>
            <span id="progress-percentage">0%</span>
          </div>
          <progress aria-label="Print completion" id="progress-bar" value="0" max="100"></progress>
          <div class="printer-message-row hidden" id="printer-message-row">
            <span>Last message</span>
            <span id="printer-message">—</span>
          </div>
        </div>
      </div>
    `,
  },
  'job-details': {
    id: 'job-details',
    html: `
      <div class="panel" id="job-details-panel">
        <div class="panel-header">Job Details</div>
        <div class="panel-content">
          <div class="detail-row">
            <span>Layer</span>
            <span id="layer-info">-- / --</span>
          </div>
          <div class="detail-row">
            <span>Elapsed</span>
            <span id="elapsed-time">--:--</span>
          </div>
          <div class="detail-row">
            <span id="remaining-time-label">Remaining</span>
            <span id="time-remaining">—</span>
          </div>
          <div class="detail-row">
            <span>Weight (g)</span>
            <span id="job-weight">--</span>
          </div>
          <div class="detail-row">
            <span>Length (m)</span>
            <span id="job-length">--</span>
          </div>
          </div>
      </div>
    `,
  },
  'spoolman-tracker': {
    id: 'spoolman-tracker',
    html: `
      <div class="panel" id="spoolman-panel">
        <div class="panel-header">Spoolman Tracker</div>
        <div class="panel-content">
          <div id="spoolman-disabled" class="spoolman-state hidden">
            <div class="spoolman-message" id="spoolman-disabled-message">Spoolman integration is disabled</div>
          </div>
          <div id="spoolman-station" class="spoolman-state hidden">
            <div class="spoolman-message" id="spoolman-station-note">Choose a spool for each tool when you match materials for an upload.</div>
            <div class="spool-stats" id="spoolman-station-job"></div>
            <div class="spool-meta" id="spoolman-station-summary"></div>
          </div>
          <div id="spoolman-no-spool" class="spoolman-state hidden">
            <div class="spoolman-message">No spool selected</div>
            <button id="btn-select-spool" class="control-btn">Select Spool</button>
          </div>
          <div id="spoolman-active" class="spoolman-state hidden">
            <div class="spool-info">
              <div class="spool-color-indicator" id="spool-color"></div>
              <div class="spool-details">
                <div class="spool-name" id="spool-name">--</div>
                <div class="spool-meta" id="spool-meta">--</div>
              </div>
            </div>
            <div class="spool-stats">
              <div class="stat-row">
                <span>Remaining:</span>
                <span id="spool-remaining">--</span>
              </div>
            </div>
            <button id="btn-change-spool" class="temp-btn">Change</button>
          </div>
        </div>
      </div>
    `,
  },
  'ifs-station': {
    id: 'ifs-station',
    html: `
      <div class="panel ifs-card" id="ifs-station-panel">
        <div class="panel-header">Material Station</div>
        <div class="panel-content">
          <div class="ifs-card-state ifs-card-unavailable hidden">
            <div class="ifs-card-message">Material station not available on this printer</div>
          </div>
          <div class="ifs-card-state ifs-card-disconnected hidden">
            <div class="ifs-card-message">Material station disconnected</div>
          </div>
          <div class="ifs-card-state ifs-card-active hidden">
            <div class="ifs-card-slots">
              <button type="button" class="ifs-card-slot" data-slot="1">
                <span class="ifs-card-swatch"></span>
                <span class="ifs-card-slot-info">
                  <span class="ifs-card-slot-label">Slot 1</span>
                  <span class="ifs-card-slot-material">Empty</span>
                </span>
              </button>
              <button type="button" class="ifs-card-slot" data-slot="2">
                <span class="ifs-card-swatch"></span>
                <span class="ifs-card-slot-info">
                  <span class="ifs-card-slot-label">Slot 2</span>
                  <span class="ifs-card-slot-material">Empty</span>
                </span>
              </button>
              <button type="button" class="ifs-card-slot" data-slot="3">
                <span class="ifs-card-swatch"></span>
                <span class="ifs-card-slot-info">
                  <span class="ifs-card-slot-label">Slot 3</span>
                  <span class="ifs-card-slot-material">Empty</span>
                </span>
              </button>
              <button type="button" class="ifs-card-slot" data-slot="4">
                <span class="ifs-card-swatch"></span>
                <span class="ifs-card-slot-info">
                  <span class="ifs-card-slot-label">Slot 4</span>
                  <span class="ifs-card-slot-material">Empty</span>
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    `,
  },
};

const DEFAULT_LAYOUT_COMPONENTS: WebUIComponentLayoutMap = {
  camera: { x: 0, y: 3, w: 5, h: 4 },
  controls: { x: 5, y: 3, w: 4, h: 4 },
  'model-preview': { x: 9, y: 3, w: 3, h: 2 },
  'printer-state': { x: 9, y: 5, w: 3, h: 2 },
  'temp-control': { x: 9, y: 0, w: 3, h: 3 },
  'creator5-temperature': { x: 8, y: 7, w: 4, h: 4 },
    'job-progress': { x: 0, y: 0, w: 5, h: 3 },
  'job-details': { x: 5, y: 0, w: 4, h: 3 },
  'spoolman-tracker': { x: 3, y: 7, w: 5, h: 2 },
  'ifs-station': { x: 0, y: 9, w: 8, h: 4 },
};

const COMPONENT_IDS = Object.keys(COMPONENT_DEFINITIONS);

export const DEFAULT_LAYOUT: WebUIGridLayout = {
  version: DEFAULT_LAYOUT_VERSION,
  components: DEFAULT_LAYOUT_COMPONENTS,
};

function cloneLayout(layout: WebUIComponentLayout | undefined): WebUIComponentLayout | undefined {
  if (!layout) {
    return undefined;
  }
  return { ...layout };
}

function cloneGridLayout(layout: WebUIGridLayout): WebUIGridLayout {
  const clonedEntries = Object.entries(layout.components ?? {}).reduce<WebUIComponentLayoutMap>(
    (acc, [componentId, config]) => {
      acc[componentId] = cloneLayout(config);
      return acc;
    },
    {}
  );

  return {
    version: layout.version,
    components: clonedEntries,
    hiddenComponents: layout.hiddenComponents ? [...layout.hiddenComponents] : undefined,
  };
}

export function getComponentDefinition(componentId: string): WebUIComponentDefinition | undefined {
  return COMPONENT_DEFINITIONS[componentId];
}

export function getDefaultLayoutConfig(componentId: string): WebUIComponentLayout | undefined {
  return cloneLayout(DEFAULT_LAYOUT_COMPONENTS[componentId]);
}

export function getAllComponentIds(): string[] {
  return [...COMPONENT_IDS];
}

export function getComponentTemplate(componentId: string): WebUIComponentTemplate | undefined {
  return COMPONENT_TEMPLATES[componentId];
}

const componentInstanceCache = new Map<string, HTMLElement>();

export function createComponentElement(componentId: string): HTMLElement {
  const cached = componentInstanceCache.get(componentId);
  if (cached) {
    return cached;
  }

  const template = COMPONENT_TEMPLATES[componentId];
  if (!template) {
    throw new Error(`Unknown component: ${componentId}`);
  }

  const wrapper = document.createElement('template');
  wrapper.innerHTML = template.html.trim();
  const element = wrapper.content.firstElementChild as HTMLElement | null;
  if (!element) {
    throw new Error(`Template missing root element for ${componentId}`);
  }

  element.dataset.componentId = componentId;
  componentInstanceCache.set(componentId, element);
  return element;
}

export const componentRegistry = {
  getDefinition: getComponentDefinition,
  getDefault: getDefaultLayoutConfig,
  getAllIds: getAllComponentIds,
  getTemplate: getComponentTemplate,
  createElement: createComponentElement,
  getDefaultLayout(): WebUIGridLayout {
    return cloneGridLayout(DEFAULT_LAYOUT);
  },
};
