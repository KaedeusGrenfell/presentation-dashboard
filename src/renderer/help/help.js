/* Help page: sets the app version (passed by main as ?v=) with textContent. */
(function () {
  'use strict';
  var v = new URLSearchParams(window.location.search).get('v');
  if (v && /^[0-9A-Za-z.+-]{1,32}$/.test(v)) {
    document.getElementById('version').textContent = v;
  }
})();
