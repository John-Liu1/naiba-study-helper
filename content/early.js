/* 学习通 LLM 助手 · 早期补丁（页面主世界，document_start）
   必须在播放器脚本注册监听之前打补丁，否则无效。能力由 window.__lhCfg 控制，默认全关：
   1) 伪装可见：文档隐藏/切标签/失焦/页面隐藏事件全部按住（含带前缀属性与 on* 属性写法）
   2) 屏蔽监听：visibilitychange、blur 这类「你离开了」的监听直接不注册；已在 document_start 前注册的用捕获阶段阻断
   3) 允许跳转：播放器把进度条拖回来后，把那次「回退写入」吞掉
   4) 阻止页面自己暂停视频（宽松模式下 pause() 变空操作；驱动代码用 __lhPause 真实暂停）
   另外从 localStorage 预读上次的开关，保证刷新后补丁先于播放器生效。 */
(function () {
  'use strict';
  if (window.__lhEarly) return;
  window.__lhEarly = true;

  var cfg = { loosen: false, seek: false };
  window.__lhCfg = cfg;

  try {
    if (localStorage.getItem('lh_loosen') === '1') { cfg.loosen = true; cfg.seek = true; }
  } catch (e) {}

  /* 1) 可见性伪装 */
  try {
    var dHidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
    var dState = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    Object.defineProperty(Document.prototype, 'hidden', {
      configurable: true,
      get: function () {
        if (cfg.loosen) return false;
        return dHidden && dHidden.get ? dHidden.get.call(this) : false;
      }
    });
    Object.defineProperty(Document.prototype, 'visibilityState', {
      configurable: true,
      get: function () {
        if (cfg.loosen) return 'visible';
        return dState && dState.get ? dState.get.call(this) : 'visible';
      }
    });
  } catch (e) {}

  /* 1.1) 带前缀的可见性属性也一起伪装 */
  try {
    var HIDDEN_KEYS = ['webkitHidden', 'mozHidden', 'msHidden'];
    for (var hi = 0; hi < HIDDEN_KEYS.length; hi++) {
      (function (k) {
        if (!(k in Document.prototype)) return;
        var d0 = Object.getOwnPropertyDescriptor(Document.prototype, k);
        if (!d0) return;
        Object.defineProperty(Document.prototype, k, {
          configurable: true,
          get: function () {
            if (cfg.loosen) return false;
            return d0.get ? d0.get.call(this) : false;
          }
        });
      })(HIDDEN_KEYS[hi]);
    }
    var STATE_KEYS = ['webkitVisibilityState', 'mozVisibilityState', 'msVisibilityState'];
    for (var si = 0; si < STATE_KEYS.length; si++) {
      (function (k) {
        if (!(k in Document.prototype)) return;
        var d0 = Object.getOwnPropertyDescriptor(Document.prototype, k);
        if (!d0) return;
        Object.defineProperty(Document.prototype, k, {
          configurable: true,
          get: function () {
            if (cfg.loosen) return 'visible';
            return d0.get ? d0.get.call(this) : 'visible';
          }
        });
      })(STATE_KEYS[si]);
    }
  } catch (e) {}

  /* 1.5) 焦点永远为真 */
  try {
    var origHasFocus = Document.prototype.hasFocus;
    Document.prototype.hasFocus = function () {
      if (cfg.loosen) return true;
      return origHasFocus.call(this);
    };
  } catch (e) {}

  /* 1.6) onblur / onvisibilitychange / onpagehide 属性写法也拦掉 */
  try {
    var ON_KEYS = ['onblur', 'onvisibilitychange', 'onpagehide'];
    var patchOn = function (obj) {
      for (var i = 0; i < ON_KEYS.length; i++) {
        (function (key) {
          var d0 = null, p = obj;
          while (p && !d0) {
            try { d0 = Object.getOwnPropertyDescriptor(p, key); } catch (e) { d0 = null; }
            if (!d0) p = Object.getPrototypeOf(p);
          }
          if (!d0 || !d0.set) return;
          try {
            Object.defineProperty(obj, key, {
              configurable: true,
              get: function () { return cfg.loosen ? null : (d0.get ? d0.get.call(obj) : null); },
              set: function (fn) {
                if (cfg.loosen) return;
                d0.set.call(obj, fn);
              }
            });
          } catch (e) {}
        })(ON_KEYS[i]);
      }
    };
    patchOn(window);
    patchOn(document);
  } catch (e) {}

  /* 2.0) 捕获阶段阻断已注册/后注册的离开类事件；必须在包装 addEventListener 之前注册 */
  try {
    var STOP = {
      visibilitychange: 1, webkitvisibilitychange: 1,
      mozvisibilitychange: 1, blur: 1, pagehide: 1, freeze: 1
    };
    var stopEv = function (ev) {
      if (!cfg.loosen) return;
      if (STOP[ev.type]) {
        try { ev.stopImmediatePropagation(); ev.preventDefault(); } catch (e) {}
      }
    };
    var STOP_KEYS = ['visibilitychange', 'webkitvisibilitychange', 'mozvisibilitychange', 'blur', 'pagehide', 'freeze'];
    for (var sk = 0; sk < STOP_KEYS.length; sk++) {
      try { window.addEventListener(STOP_KEYS[sk], stopEv, true); } catch (e) {}
      try { document.addEventListener(STOP_KEYS[sk], stopEv, true); } catch (e) {}
    }
  } catch (e) {}

  /* 2) 拦截「离开页面」类监听（宽松模式开启后新注册的一律不注册） */
  try {
    var origAdd = EventTarget.prototype.addEventListener;
    var BLOCK = {
      visibilitychange: 1,
      webkitvisibilitychange: 1,
      mozvisibilitychange: 1,
      blur: 1,
      pagehide: 1,
      freeze: 1
    };
    var told = {};
    window.__lhOrigAdd = origAdd;
    EventTarget.prototype.addEventListener = function (type, fn, opt) {
      if (cfg.loosen && BLOCK[type]) {
        // 每种事件只提示一次，别把控制台刷满
        if (!told[type]) { told[type] = 1; try { console.log('[LLM助手] 已拦截监听：' + type + '（宽松模式，只提示一次）'); } catch (e) {} }
        return;
      }
      return origAdd.call(this, type, fn, opt);
    };
  } catch (e) {}

  /* 3) 吞掉拖拽后的回退写入 */
  try {
    var desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
    if (desc && desc.set) {
      var jump = { el: null, t: 0, at: 0 };
      var onSeek = function (ev) {
        var v = ev.target;
        if (!v || !v.tagName || String(v.tagName).toUpperCase() !== 'VIDEO') return;
        if (!cfg.seek) return;
        jump.el = v;
        jump.t = v.currentTime;
        jump.at = Date.now();
        try { console.log('[LLM助手] 准许跳转到 ' + Math.round(v.currentTime) + ' 秒'); } catch (e) {}
      };
      document.addEventListener('seeking', onSeek, true);
      Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
        configurable: true,
        get: function () { return desc.get.call(this); },
        set: function (val) {
          if (cfg.seek && jump.el === this && Date.now() - jump.at < 1500 && Math.abs(val - jump.t) > 1) {
            try { console.log('[LLM助手] 已拦截回退：' + Math.round(val) + ' → 保持 ' + Math.round(jump.t)); } catch (e) {}
            desc.set.call(this, jump.t);
            return;
          }
          desc.set.call(this, val);
        }
      });
    }
  } catch (e) {}

  /* 4) 宽松模式下忽略页面主动暂停；驱动代码用 __lhPause 真实暂停 */
  try {
    var origPause = HTMLMediaElement.prototype.pause;
    HTMLMediaElement.prototype.__lhPause = function () {
      return origPause.apply(this, arguments);
    };
    HTMLMediaElement.prototype.pause = function () {
      if (cfg.loosen && !this.ended) return;
      return origPause.apply(this, arguments);
    };
  } catch (e) {}
})();