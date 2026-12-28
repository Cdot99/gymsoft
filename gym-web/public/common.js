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
const day = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const el = (tag, text, cls = "") => Object.assign(document.createElement(tag), { textContent: text, className: cls });
function table(id, heads, rows, empty) {
  const t = el("table", ""), top = t.insertRow();
  heads.forEach((h) => top.append(el("th", h)));
  rows.forEach((cells) => { const tr = t.insertRow(); cells.forEach((c) => tr.insertCell().append(c)); });
  $(id).replaceChildren(rows.length ? t : el("p", empty));
}
function toast(text) { $("toast").textContent = text; $("toast").hidden = false; setTimeout(() => ($("toast").hidden = true), 3000); }
document.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => {
  document.querySelectorAll("[data-tab]").forEach((x) => x.classList.toggle("on", x === b));
  document.querySelectorAll("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== b.dataset.tab));
}));
