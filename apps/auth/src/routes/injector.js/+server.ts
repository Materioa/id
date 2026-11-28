import type { RequestEvent } from '@sveltejs/kit';

export async function GET({ url }: RequestEvent) {
  const origin = url.origin;
  const script = `/*! Materio ID UI Injector */
(function (global) {
  if (global.MaterioInjector) return;

  var OVERLAY_ID = 'materio-id-injector-overlay';

  function closeLoginCard() {
    var existing = document.getElementById(OVERLAY_ID);
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
    if (global.__materioInjectorKeyHandler) {
      document.removeEventListener('keydown', global.__materioInjectorKeyHandler);
      global.__materioInjectorKeyHandler = null;
    }
    if (global.__materioInjectorMsgHandler) {
      global.removeEventListener('message', global.__materioInjectorMsgHandler);
      global.__materioInjectorMsgHandler = null;
    }
  }

  function showLoginCard(opts) {
    opts = opts || {};
    closeLoginCard();

    var authOrigin = (opts.authUrl || '${origin}').replace(/\\/$/, '');
    var callbackUrl = opts.callbackUrl || (global.location.origin + '/auth/callback');
    var isDark = typeof opts.dark === 'boolean'
      ? opts.dark
      : (document.body.classList.contains('dark-mode') ||
         document.body.classList.contains('coffee-dark-mode') ||
         document.body.classList.contains('amoled-mode') ||
         document.documentElement.classList.contains('dark'));

    var overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Sign in to Materio ID');
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:99999',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'padding:16px',
      'background:rgba(0,0,0,0.48)',
      'backdrop-filter:blur(6px)',
      '-webkit-backdrop-filter:blur(6px)',
      'opacity:0',
      'transition:opacity 220ms cubic-bezier(0.16, 1, 0.3, 1)'
    ].join(';');

    var frameWrap = document.createElement('div');
    frameWrap.style.cssText = 'width:100%;max-width:480px;display:flex;align-items:center;justify-content:center;';

    var iframe = document.createElement('iframe');
    var src = authOrigin + '/embed/login?embed=1&theme=' + (isDark ? 'dark' : 'light') + '&callback=' + encodeURIComponent(callbackUrl);
    iframe.src = src;
    iframe.title = 'Materio ID Sign In';
    iframe.allow = 'clipboard-write';
    iframe.style.cssText = [
      'width:100%',
      'max-width:480px',
      'height:590px',
      'max-height:92vh',
      'border:none',
      'background:transparent',
      'color-scheme:' + (isDark ? 'dark' : 'light'),
      'overflow:hidden'
    ].join(';');

    frameWrap.appendChild(iframe);
    overlay.appendChild(frameWrap);
    document.body.appendChild(overlay);

    requestAnimationFrame(function () {
      overlay.style.opacity = '1';
    });

    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay) {
        closeLoginCard();
        if (typeof opts.onClose === 'function') opts.onClose();
      }
    });

    global.__materioInjectorKeyHandler = function (ev) {
      if (ev.key === 'Escape') {
        closeLoginCard();
        if (typeof opts.onClose === 'function') opts.onClose();
      }
    };
    document.addEventListener('keydown', global.__materioInjectorKeyHandler);

    global.__materioInjectorMsgHandler = function (ev) {
      if (!ev || !ev.data || typeof ev.data !== 'object') return;
      if (ev.data.type === 'materio:injector:close') {
        closeLoginCard();
        if (typeof opts.onClose === 'function') opts.onClose();
      } else if (ev.data.type === 'materio:auth:success') {
        closeLoginCard();
        if (typeof opts.onSuccess === 'function') {
          opts.onSuccess(ev.data);
        }
      }
    };
    global.addEventListener('message', global.__materioInjectorMsgHandler);

    return { close: closeLoginCard, iframe: iframe };
  }

  function triggerIntent(intent, payload) {
    var detail = Object.assign({ intent: intent }, payload || {});
    global.dispatchEvent(new CustomEvent('materio:intent', { detail: detail }));
    if (typeof global.__materioTriggerIntent === 'function') {
      global.__materioTriggerIntent(intent, payload || {});
    }
  }

  global.MaterioInjector = {
    version: '1.0.0',
    showLoginCard: showLoginCard,
    closeLoginCard: closeLoginCard,
    triggerIntent: triggerIntent
  };
})(typeof window !== 'undefined' ? window : globalThis);
`;

  return new Response(script, {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=60',
      'Access-Control-Allow-Origin': '*'
    }
  });
}
