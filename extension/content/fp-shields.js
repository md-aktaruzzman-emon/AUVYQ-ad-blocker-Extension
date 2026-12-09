/*
 * AUVYQ fingerprint shields — invoked strictly via chrome.scripting.executeScript({ world: 'MAIN' })
 * from the trusted background service worker. Default OFF; every shield is flag-gated.
 *
 * Security & Privacy Invariants:
 *   - Zero page-visible DOM event config listeners: websites cannot toggle or tamper shields.
 *   - 100% self-contained function body for safe MAIN-world serialization.
 *   - Per-document idempotent non-enumerable guard prevents duplicate prototype wrapping.
 */

export function applyFpShieldsMainWorld(rawFlags) {
  if (typeof rawFlags !== 'object' || rawFlags === null || Array.isArray(rawFlags)) return;

  const GUARD_PROP = '__shield_applied_flags__';
  let appliedFlags = Object.prototype.hasOwnProperty.call(window, GUARD_PROP) ? window[GUARD_PROP] : null;
  if (typeof appliedFlags !== 'object' || appliedFlags === null) {
    appliedFlags = Object.create(null);
    try {
      Object.defineProperty(window, GUARD_PROP, {
        value: appliedFlags,
        writable: false,
        enumerable: false,
        configurable: false
      });
    } catch {
      // non-fatal fallback to local guard for this call
    }
  }

  function installCanvasShield() {
    try {
      const originalGetImageData = CanvasRenderingContext2D.prototype.getImageData;
      CanvasRenderingContext2D.prototype.getImageData = function getImageData(...args) {
        const data = originalGetImageData.apply(this, args);
        const cloned = new ImageData(new Uint8ClampedArray(data.data), data.width, data.height);
        for (let i = 0; i < cloned.data.length; i += 4) {
          cloned.data[i] = cloned.data[i] & ~1;
          cloned.data[i + 1] = cloned.data[i + 1] & ~1;
          cloned.data[i + 2] = cloned.data[i + 2] & ~1;
        }
        return cloned;
      };

      const originalToDataURL = HTMLCanvasElement.prototype.toDataURL;
      const origToDataURL = originalToDataURL;
      HTMLCanvasElement.prototype.toDataURL = function toDataURL(...args) {
        const gl = this.getContext('webgl') || this.getContext('webgl2');
        if (gl) {
          return origToDataURL.apply(this, arguments);
        }
        if (this.width > 0 && this.height > 0) {
          try {
            const offscreen = document.createElement('canvas');
            offscreen.width = this.width;
            offscreen.height = this.height;
            const offCtx = offscreen.getContext('2d');
            if (offCtx !== null) {
              offCtx.drawImage(this, 0, 0);
              const imgData = originalGetImageData.call(offCtx, 0, 0, this.width, this.height);
              for (let i = 0; i < imgData.data.length; i += 4) {
                imgData.data[i] = imgData.data[i] & ~1;
                imgData.data[i + 1] = imgData.data[i + 1] & ~1;
                imgData.data[i + 2] = imgData.data[i + 2] & ~1;
              }
              offCtx.putImageData(imgData, 0, 0);
              return originalToDataURL.apply(offscreen, args);
            }
          } catch { /* canvas may be tainted */ }
        }
        return originalToDataURL.apply(this, args);
      };
    } catch { /* non-fatal */ }
  }

  function installWebglShield() {
    try {
      const standardVendor = 'Google Inc. (Intel)';
      const standardRenderer = 'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0)';

      const original = WebGLRenderingContext.prototype.getParameter;
      WebGLRenderingContext.prototype.getParameter = function getParameter(parameter) {
        if (parameter === 37445) return standardVendor;
        if (parameter === 37446) return standardRenderer;
        return original.call(this, parameter);
      };

      if (typeof WebGL2RenderingContext !== 'undefined') {
        const original2 = WebGL2RenderingContext.prototype.getParameter;
        WebGL2RenderingContext.prototype.getParameter = function getParameter(parameter) {
          if (parameter === 37445) return standardVendor;
          if (parameter === 37446) return standardRenderer;
          return original2.call(this, parameter);
        };
      }
    } catch { /* non-fatal */ }
  }

  function installNavigatorShield() {
    try {
      Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', {
        get: () => 4,
        configurable: true,
        enumerable: true
      });
      Object.defineProperty(Navigator.prototype, 'deviceMemory', {
        get: () => 4,
        configurable: true,
        enumerable: true
      });
    } catch { /* non-fatal */ }
  }

  function installScreenShield() {
    try {
      Object.defineProperty(Screen.prototype, 'availLeft', { get: () => 0, configurable: true });
      Object.defineProperty(Screen.prototype, 'availTop', { get: () => 0, configurable: true });
      Object.defineProperty(Screen.prototype, 'availWidth', {
        get: function () { return this.width; },
        configurable: true
      });
      Object.defineProperty(Screen.prototype, 'availHeight', {
        get: function () { return this.height; },
        configurable: true
      });
    } catch { /* non-fatal */ }
  }

  function installTimingShield() {
    try {
      const originalNow = Performance.prototype.now;
      Performance.prototype.now = function now() {
        return Math.round(originalNow.call(this) * 10) / 10;
      };

      if (typeof AudioBuffer !== 'undefined' && AudioBuffer.prototype.getChannelData) {
        const origGetChannelData = AudioBuffer.prototype.getChannelData;
        AudioBuffer.prototype.getChannelData = function getChannelData(channel) {
          const data = origGetChannelData.call(this, channel);
          for (let i = 0; i < data.length; i += 64) {
            data[i] = Math.round(data[i] * 100000) / 100000;
          }
          return data;
        };
      }
    } catch { /* non-fatal */ }
  }

  const INSTALLERS = {
    canvas: installCanvasShield,
    webgl: installWebglShield,
    navigator: installNavigatorShield,
    screen: installScreenShield,
    timing: installTimingShield
  };

  for (const [name, install] of Object.entries(INSTALLERS)) {
    if (Object.prototype.hasOwnProperty.call(rawFlags, name) && rawFlags[name] === true && !appliedFlags[name]) {
      appliedFlags[name] = true;
      try { install(); } catch { /* isolated shield failure */ }
    }
  }
}
