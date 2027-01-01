import type { ReferralProgram } from '@/types/database'

export function hubLink(baseUrl: string, program: ReferralProgram, esp: 'aweber' | 'other') {
  const id = esp === 'aweber' ? '{{subscriber.email | hash_md5}}' : 'SUBSCRIBER_ID'
  return `${baseUrl}/r/${program.link_id}/me?id=${id}`
}

const customField = (name: string) => `subscriber.custom_field['${name}']`

/** The signup page's address, ready for a share code to be added to the end. */
function signupUrlPrefix(program: ReferralProgram) {
  const url = new URL(program.destination_url)
  url.searchParams.delete('ref')
  url.hash = ''
  return `${url}${url.search ? '&' : '?'}ref=`
}

/** Email, AWeber: the subscriber's own link, or their share page if they have no code yet. */
export function shareLinkSnippet(baseUrl: string, program: ReferralProgram) {
  const code = customField(program.aweber_share_field)
  return `{% if ${code} %}${signupUrlPrefix(program)}{{ ${code} }}{% else %}${hubLink(baseUrl, program, 'aweber')}{% endif %}`
}

/** Email, AWeber: link for a "Share on Facebook" button. Without a code it shares the plain signup page. */
export function facebookLink(program: ReferralProgram) {
  return `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(signupUrlPrefix(program))}{{ ${customField(program.aweber_share_field)} }}`
}

/**
 * Signup page, AWeber: remember ?ref= and submit it with every email form,
 * along with a new share code so the welcome email can include their link.
 * Also reports the visit, since links in emails skip Backtalk's own redirect.
 * Forms can be injected late by AWeber's form script, hence the observer.
 */
export function aweberSignupSnippet(baseUrl: string, program: ReferralProgram) {
  const key = JSON.stringify(`bt_ref_${program.link_id}`)
  const refField = JSON.stringify(`custom ${program.aweber_ref_field}`)
  const codeField = JSON.stringify(`custom ${program.aweber_share_field}`)
  const visitUrl = JSON.stringify(`${baseUrl}/api/referrals/visit?program=${program.link_id}`)
  return `<script>
(function () {
  var key = ${key}, ref = new URLSearchParams(location.search).get('ref');
  // Count the click
  if (ref) new Image().src = ${visitUrl} + '&ref=' + encodeURIComponent(ref);
  try { if (ref) localStorage.setItem(key, ref); else ref = localStorage.getItem(key); } catch (e) {}
  // The new subscriber's own share code
  var code = Array.from(crypto.getRandomValues(new Uint32Array(10)), function (n) {
    return (n % 36).toString(36);
  }).join('');
  function set(form, name, value) {
    var input = form.querySelector('input[name="' + name + '"]');
    if (!input) {
      input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      form.appendChild(input);
    }
    if (input.value !== value) input.value = value;
  }
  function fill() {
    document.querySelectorAll('form').forEach(function (form) {
      if (!form.querySelector('input[name="email"]')) return;
      set(form, ${codeField}, code);
      if (ref) set(form, ${refField}, ref);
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
  const variable = customField(program.aweber_count_field!)
  return `{% if ${variable} %}You've referred {{ ${variable} }} so far.{% endif %}`
}
