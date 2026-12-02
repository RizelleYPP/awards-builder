// Use the light/dark choice made in the builder (normally done by theme.js; this covers the case it didn't load).
(function () {
  if (window.apbTheme) return;
  var t = null;
  try { t = localStorage.getItem('apb-theme'); } catch (e) {}
  document.documentElement.setAttribute('data-theme', t === 'dark' ? 'dark' : 'light');
})();

function captchaUnavailable() {
  var error = document.getElementById('error');
  error.textContent = 'Verification could not load. Refresh the page and try again.';
  error.hidden = false;
}

// Show / hide the password.
(function () {
  var btn = document.getElementById('pw-toggle');
  var input = document.getElementById('password');
  if (!btn || !input) return;
  btn.addEventListener('click', function () {
    var show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', show ? 'true' : 'false');
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    input.focus();
  });
  // Hide it again before sending, so the browser treats it as a password.
  input.form.addEventListener('submit', function () { input.type = 'password'; });
})();

// Caps Lock warning while typing the password.
(function () {
  var input = document.getElementById('password');
  var hint = document.getElementById('caps');
  if (!input || !hint) return;
  function check(e) { if (e.getModifierState) hint.hidden = !e.getModifierState('CapsLock'); }
  input.addEventListener('keydown', check);
  input.addEventListener('keyup', check);
  input.addEventListener('blur', function () { hint.hidden = true; });
})();

// Sending: keep the username for the next try, and show that it's working.
(function () {
  var form = document.querySelector('form.stack');
  var user = document.getElementById('username');
  var btn = document.getElementById('login-btn');
  if (!form) return;
  form.addEventListener('submit', function (event) {
    var response = form.querySelector('[name="h-captcha-response"]');
    if (form.querySelector('.h-captcha') && (!response || !response.value)) {
      event.preventDefault();
      var error = document.getElementById('error');
      error.textContent = 'Complete the verification before logging in.';
      error.hidden = false;
      return;
    }
    try { sessionStorage.setItem('apb-login-user', user.value); } catch (e) {}
    btn.disabled = true;
    btn.textContent = 'Logging in…';
  });
  // Coming back with the page from the browser's back button: make the button usable again.
  window.addEventListener('pageshow', function () { btn.disabled = false; btn.textContent = 'Log in'; });
})();

// Messages: wrong login, too many tries, session ended, logged out.
(function () {
  var q = new URLSearchParams(location.search);
  var e = q.get('e');
  var user = document.getElementById('username');
  var pw = document.getElementById('password');
  var err = document.getElementById('error');
  var note = document.getElementById('note');
  if (e) {
    if (e === 'expired') {
      note.textContent = 'Your session ended. Log in again to keep working.';
      note.hidden = false;
    } else if (e === 'captcha' || e === 'unavailable') {
      err.textContent = e === 'captcha' ? 'Complete the verification and try again.' : 'Verification is temporarily unavailable. Please try again.';
      err.hidden = false;
    } else {
      err.textContent = e === 'locked'
        ? 'Too many wrong tries. Wait 15 minutes, then try again.'
        : 'That username or password is wrong, or the account is turned off. Try again or ask an admin.';
      err.hidden = false;
    }
    try {
      var last = sessionStorage.getItem('apb-login-user');
      if (last) { user.value = last; if (e !== 'expired') pw.focus(); }
    } catch (x) {}
  } else if (q.has('bye')) {
    note.textContent = 'You’re logged out.';
    note.hidden = false;
  }
  // tidy the address bar so a refresh doesn't show the message again
  if (e || q.has('bye')) { try { history.replaceState(null, '', location.pathname); } catch (x) {} }
})();
