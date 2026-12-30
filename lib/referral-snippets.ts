import type { ReferralProgram } from '@/types/database'

export function hubLink(baseUrl: string, program: ReferralProgram, esp: 'aweber' | 'other') {
  const id = esp === 'aweber' ? '{{subscriber.email | hash_md5}}' : 'SUBSCRIBER_ID'
  return `${baseUrl}/r/${program.link_id}/me?id=${id}`
}

/**
 * Signup page, AWeber: remember ?ref= and submit it with every email form.
 * Forms can be injected late by AWeber's form script, hence the observer.
 */
export function aweberSignupSnippet(program: ReferralProgram) {
  const key = JSON.stringify(`bt_ref_${program.link_id}`)
  const field = JSON.stringify(`custom ${program.aweber_ref_field}`)
  return `<script>
(function () {
  var key = ${key}, field = ${field}, ref = new URLSearchParams(location.search).get('ref');
  try { if (ref) localStorage.setItem(key, ref); else ref = localStorage.getItem(key); } catch (e) {}
  if (!ref) return;
  function fill() {
    document.querySelectorAll('form').forEach(function (form) {
      if (!form.querySelector('input[name="email"]')) return;
      var input = form.querySelector('input[name="' + field + '"]');
      if (!input) {
        input = document.createElement('input');
        input.type = 'hidden';
        input.name = field;
        form.appendChild(input);
      }
      if (input.value !== ref) input.value = ref;
    });
  }
  fill();
  new MutationObserver(fill).observe(document.documentElement, { childList: true, subtree: true });
})();
</script>`
}

/** Signup page, any ESP: remember ?ref= until the thank-you page. */
export function pixelSignupSnippet(program: ReferralProgram) {
  const key = JSON.stringify(`bt_ref_${program.link_id}`)
  return `<script>
(function () {
  var ref = new URLSearchParams(location.search).get('ref');
  if (ref) localStorage.setItem(${key}, ref);
})();
</script>`
}

/** Thank-you page, any ESP: report the signup. */
export function pixelThankYouSnippet(baseUrl: string, program: ReferralProgram) {
  const key = JSON.stringify(`bt_ref_${program.link_id}`)
  const url = JSON.stringify(`${baseUrl}/api/referrals/convert?program=${program.link_id}`)
  return `<script>
(function () {
  var id = ''; // Optional: the new subscriber's ID in your ESP
  var key = ${key};
  var ref = new URLSearchParams(location.search).get('ref') || localStorage.getItem(key);
  if (!ref) return;
  new Image().src = ${url} + '&ref=' + encodeURIComponent(ref) + '&id=' + encodeURIComponent(id);
  localStorage.removeItem(key);
})();
</script>`
}

export function countSnippet(program: ReferralProgram) {
  const variable = `subscriber.custom_field['${program.aweber_count_field}']`
  return `{% if ${variable} %}You've referred {{ ${variable} }} so far.{% endif %}`
}
