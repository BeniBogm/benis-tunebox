// What you see when you open the server's own address: choosing the password and starting the group, once.
const STYLE = `body{margin:0;min-height:100vh;display:grid;place-items:center;background:#121418;color:#f4f5f7;font:17px/1.5 system-ui,sans-serif}
main{max-width:26rem;padding:24px;text-align:center}h1{font-size:26px;margin:0 0 8px}p{margin:0 0 16px;color:#b9bdc6}
button{font:600 17px system-ui;padding:14px 26px;border:0;border-radius:26px;background:#ffd24a;color:#1c1600;cursor:pointer}
input{box-sizing:border-box;width:100%;font:17px system-ui;padding:14px 16px;margin:0 0 16px;border:0;border-radius:14px;background:#24272d;color:inherit;text-align:center;text-transform:uppercase}
input::placeholder{text-transform:none}
strong{display:block;font:700 28px/1.3 ui-monospace,Consolas,monospace;color:#ffd24a;margin:12px 0 20px;user-select:all}[hidden]{display:none}#oops{margin-top:14px}`;

const SCRIPT = `const $=id=>document.getElementById(id);$('start').onsubmit=async e=>{e.preventDefault();$('go').disabled=true;
try{const r=await fetch('/setup',{method:'POST',body:JSON.stringify({password:$('password').value})}),d=await r.json();if(!r.ok)throw d.error;$('code').textContent=d.code;$('chosen').textContent=d.password;$('start').hidden=true;$('done').hidden=false}
catch(e){$('go').disabled=false;$('oops').textContent=e==='taken'?'This group was already started.':e==='short-password'?'Choose a password with at least 4 letters or numbers.':'That did not work. Try again.'}}`;

export function page(started) {
  const inside = started
    ? '<h1>The shared playlist is on</h1><p>Open Benis Tunebox and go to Playlists, then Shared.</p>'
    : `<form id="start"><h1>Start your shared playlist</h1><p>Choose the password that you and your friends type the first time you open Shared.</p>
<input id="password" placeholder="Password" aria-label="Password" maxlength="40" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false">
<button id="go">Start the group</button><p id="oops" role="alert"></p></form>
<div id="done" hidden><h1>Your own code</h1><strong id="code"></strong><p>In Benis Tunebox on your iPhone, go to Playlists, then Shared. Type the password <b id="chosen"></b> first, then this code. It makes you the owner.</p>
<p>Save it somewhere safe and keep it to yourself. It is only shown now. Your friends get their own code from the app.</p></div><script>${SCRIPT}</script>`;
  return new Response(`<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex">
<title>Benis Tunebox</title><style>${STYLE}</style><main>${inside}</main></html>`, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' },
  });
}
