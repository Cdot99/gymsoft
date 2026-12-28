const $ = (id) => document.getElementById(id);
let token = sessionStorage.getItem(KEY);
async function api(path, body) {
  const r = await fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: body && JSON.stringify(body),
  });
  const data = await r.json();
  if (r.status === 401 && token) logout();
  if (!r.ok) throw new Error(data.error);
  return data;
}
function onSubmit(id, fn) {
  $(id).onsubmit = async (e) => {
    e.preventDefault();
    const button = e.submitter; button.disabled = true;
    try { await fn(Object.fromEntries(new FormData(e.target)), button.value); e.target.reset(); }
    catch (err) { alert(err.message); }
    button.disabled = false;
  };
}
function signIn(t) { sessionStorage.setItem(KEY, t); location.reload(); }
function logout() { sessionStorage.removeItem(KEY); location.reload(); }
const line = (parent, text) => parent.appendChild(Object.assign(document.createElement("p"), { textContent: text }));
const day = (d) => new Date(d).toLocaleDateString("en-GB");
