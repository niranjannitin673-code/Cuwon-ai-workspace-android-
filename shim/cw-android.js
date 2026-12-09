/* Cuwon Android bridge — sirf Capacitor (native app) mein active hota hai.
   Browser/web version pe kuch nahi badalta. */
(function () {
  'use strict';
  var C = window.Capacitor;
  if (!C || !C.isNativePlatform || !C.isNativePlatform()) return;

  function plug(n) { return (C.Plugins && C.Plugins[n]) || null; }
  function toast(m) { try { if (typeof window.toast === 'function') window.toast(m); } catch (e) {} }

  /* ---------- 1. Voice: webkitSpeechRecognition -> native SpeechRecognition ---------- */
  function installSpeech() {
    if (window.SpeechRecognition || window.webkitSpeechRecognition) return;
    if (!plug('SpeechRecognition')) return;

    function NativeSR() {
      this.lang = 'en-US';
      this.continuous = false;
      this.interimResults = false;
      this._active = false;
      this._last = '';
    }
    NativeSR.prototype._ev = function (text, final) {
      var alt = { transcript: text, confidence: 1 };
      var res = [alt];
      res.isFinal = !!final;
      res.item = function (i) { return this[i]; };
      var list = [res];
      list.item = function (i) { return this[i]; };
      return { resultIndex: 0, results: list };
    };
    NativeSR.prototype._finish = function () {
      if (!this._active) return;
      this._active = false;
      var SR = plug('SpeechRecognition');
      try { SR.removeAllListeners(); } catch (e) {}
      if (this._last && this.onresult) this.onresult(this._ev(this._last, true));
      if (this.onspeechend) this.onspeechend({});
      if (this.onend) this.onend({});
    };
    NativeSR.prototype.start = function () {
      var self = this, SR = plug('SpeechRecognition');
      if (self._active) return;
      self._active = true;
      self._last = '';
      (async function () {
        try {
          var p = await SR.requestPermissions();
          if (p && p.speechRecognition === 'denied') {
            self._active = false;
            if (self.onerror) self.onerror({ error: 'not-allowed' });
            if (self.onend) self.onend({});
            return;
          }
        } catch (e) {}
        try { await SR.removeAllListeners(); } catch (e) {}
        try {
          await SR.addListener('partialResults', function (d) {
            var t = (d && d.matches && d.matches[0]) || '';
            if (!t) return;
            self._last = t;
            if (self.onresult) self.onresult(self._ev(t, false));
          });
          await SR.addListener('listeningState', function (s) {
            if (s && s.status === 'started') { if (self.onstart) self.onstart({}); }
            else if (s && s.status === 'stopped') { self._finish(); }
          });
          await SR.start({ language: self.lang || 'en-US', maxResults: 1, partialResults: true, popup: false });
        } catch (e) {
          self._active = false;
          if (self.onerror) self.onerror({ error: 'network' });
          if (self.onend) self.onend({});
        }
      })();
    };
    NativeSR.prototype.stop = function () {
      var SR = plug('SpeechRecognition');
      try { SR.stop(); } catch (e) {}
      var self = this;
      setTimeout(function () { self._finish(); }, 400);
    };
    NativeSR.prototype.abort = NativeSR.prototype.stop;

    window.SpeechRecognition = NativeSR;
    window.webkitSpeechRecognition = NativeSR;
  }

  /* ---------- 2. Google login: popup -> native Google sign-in ---------- */
  function installAuth() {
    var FBA = plug('FirebaseAuthentication');
    if (!FBA) return;
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      if (tries > 400) { clearInterval(iv); return; }
      var fb = window.firebase;
      if (!(fb && fb.auth && fb.auth.Auth && fb.auth.Auth.prototype && fb.auth.GoogleAuthProvider)) return;
      clearInterval(iv);
      var P = fb.auth.Auth.prototype;
      var orig = P.signInWithPopup;
      if (!orig || orig._cwNative) return;
      P.signInWithPopup = async function (provider) {
        try {
          var scopes = [];
          try { scopes = (provider && provider.getScopes && provider.getScopes()) || []; } catch (e) {}
          var r = await FBA.signInWithGoogle({ skipNativeAuth: true, scopes: scopes });
          var cred = r && r.credential;
          if (!cred || !cred.idToken) throw new Error('Google sign-in ka token nahi mila');
          var c = fb.auth.GoogleAuthProvider.credential(cred.idToken, cred.accessToken || null);
          return await this.signInWithCredential(c);
        } catch (e) {
          var msg = (e && e.message) || String(e);
          if (/cancel/i.test(msg)) throw Object.assign(new Error(msg), { code: 'auth/popup-closed-by-user' });
          toast('Google login fail: ' + msg);
          throw e;
        }
      };
      P.signInWithPopup._cwNative = true;
    }, 150);
  }

  /* ---------- 3. Downloads: blob/data links -> save + share sheet ---------- */
  function safeName(n) { return String(n || 'cuwon-file').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120); }
  async function saveAndShare(href, name) {
    var FS = plug('Filesystem'), SH = plug('Share');
    if (!FS || !SH) { toast('Download is device pe supported nahi'); return; }
    try {
      var blob = await (await fetch(href)).blob();
      var b64 = await new Promise(function (res, rej) {
        var fr = new FileReader();
        fr.onload = function () { res(String(fr.result).split(',')[1] || ''); };
        fr.onerror = function () { rej(fr.error); };
        fr.readAsDataURL(blob);
      });
      var fname = safeName(name);
      var w = await FS.writeFile({ path: 'downloads/' + fname, data: b64, directory: 'CACHE', recursive: true });
      await SH.share({ title: fname, url: w.uri, dialogTitle: 'Save / Share ' + fname });
    } catch (e) {
      var m = (e && e.message) || String(e);
      if (!/cancel/i.test(m)) toast('Download fail: ' + m);
    }
  }
  function isLocalDl(a) {
    return a && a.hasAttribute && a.hasAttribute('download') && /^(blob:|data:)/.test(a.href || '');
  }
  function installDownloads() {
    var oc = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (isLocalDl(this)) { saveAndShare(this.href, this.getAttribute('download')); return; }
      return oc.apply(this, arguments);
    };
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[download]') : null;
      if (a && isLocalDl(a)) { e.preventDefault(); saveAndShare(a.href, a.getAttribute('download')); }
    }, true);
  }

  try { installSpeech(); } catch (e) { console.warn('[cw-android] speech', e); }
  try { installAuth(); } catch (e) { console.warn('[cw-android] auth', e); }
  try { installDownloads(); } catch (e) { console.warn('[cw-android] downloads', e); }
})();
