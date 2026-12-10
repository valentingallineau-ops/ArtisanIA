(() => {
  "use strict";
  const API_BASE = window.ARTISANIA_API_BASE ||
    (["localhost", "127.0.0.1"].includes(location.hostname) ? "http://127.0.0.1:8787" : "https://api.artisania.fr");
  const $ = selector => document.querySelector(selector);
  let role = null;
  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    let body = options.body;
    if (body !== undefined && typeof body !== "string") {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(body);
    }
    const response = await fetch(API_BASE + path, {
      method: options.method || "GET", headers, body,
      credentials: "include", cache: "no-store"
    });
    let payload = {};
    try { payload = await response.json(); } catch {}
    if (!response.ok) {
      const error = new Error(payload.message || payload.error || "Erreur API (" + response.status + ").");
      error.status = response.status;
      throw error;
    }
    return payload;
  }
  function message(node, value, good) {
    node.textContent = value || "";
    if (good) node.dataset.state = "success";
    else node.removeAttribute("data-state");
  }
  function show(view) {
    $("#login-view").hidden = view !== "login";
    $("#admin-denied").hidden = view !== "denied";
    $("#admin-dashboard").hidden = view !== "dashboard";
    $("#logout").hidden = view === "login";
    $("#session-state").textContent = view === "dashboard" ? "Session active" : "Accès sécurisé";
  }
  function cell(row, value) {
    const td = document.createElement("td");
    td.textContent = value === null || value === undefined || value === "" ? "—" : String(value);
    row.appendChild(td);
    return td;
  }
  function renderTenants(items) {
    const body = $("#tenant-rows");
    body.replaceChildren();
    if (!items.length) {
      const row = document.createElement("tr"), td = document.createElement("td");
      td.colSpan = 6; td.textContent = "Aucune entreprise enregistrée."; row.appendChild(td); body.appendChild(row); return;
    }
    items.forEach(item => {
      const row = document.createElement("tr");
      cell(row, item.name); cell(row, item.status); cell(row, [item.plan_key, item.subscription_status].filter(Boolean).join(" · "));
      cell(row, item.member_count); cell(row, item.created_at);
      const actionCell = document.createElement("td");
      if (role === "platform_admin") {
        const button = document.createElement("button");
        button.className = "button small " + (item.status === "active" ? "danger" : "quiet");
        button.type = "button";
        button.textContent = item.status === "active" ? "Suspendre" : "Réactiver";
        button.addEventListener("click", () => changeTenantStatus(item));
        actionCell.appendChild(button);
      } else {
        actionCell.textContent = "Lecture seule";
      }
      row.appendChild(actionCell); body.appendChild(row);
    });
  }
  function renderAudit(items) {
    const list = $("#audit-list"); list.replaceChildren();
    if (!items.length) { const p = document.createElement("p"); p.textContent = "Aucune activité pour le moment."; list.appendChild(p); return; }
    items.slice(0, 30).forEach(item => {
      const article = document.createElement("article");
      const title = document.createElement("strong"); title.textContent = item.action || "Événement";
      const detail = document.createElement("span");
      detail.textContent = [item.entity_type, item.entity_id, item.created_at].filter(Boolean).join(" · ");
      article.append(title, detail); list.appendChild(article);
    });
  }
  async function loadDashboard() {
    message($("#dashboard-message"), "Actualisation des données…");
    const results = await Promise.all([
      api("/api/v1/platform/overview"),
      api("/api/v1/platform/tenants"),
      api("/api/v1/platform/audit-events")
    ]);
    const overview = results[0].overview || {};
    $("#admin-stat-tenants").textContent = overview.tenants ?? 0;
    $("#stat-users").textContent = overview.active_users ?? 0;
    $("#stat-requests").textContent = overview.inbound_requests ?? 0;
    $("#stat-subscriptions").textContent = overview.active_subscriptions ?? 0;
    renderTenants(results[1].tenants || []);
    renderAudit(results[2].events || []);
    message($("#dashboard-message"), "Données actualisées.", true);
  }
  async function changeTenantStatus(item) {
    const status = item.status === "active" ? "suspended" : "active";
    const buttonLabel = status === "suspended" ? "suspendre" : "réactiver";
    if (!window.confirm("Confirmer : " + buttonLabel + " « " + item.name + " » ?")) return;
    try {
      await api("/api/v1/platform/tenants/" + encodeURIComponent(item.id) + "/status", {
        method: "PATCH", body: { status }
      });
      await loadDashboard();
    } catch (error) { message($("#dashboard-message"), error.message); }
  }
  async function loadSession() {
    try {
      const result = await api("/api/v1/platform/me");
      role = result.role;
      if (!["platform_admin", "support"].includes(role)) { show("denied"); return; }
      $("#role-label").textContent = role === "platform_admin" ? "Administrateur de plateforme" : "Support · lecture seule";
      show("dashboard");
      await loadDashboard();
    } catch (error) {
      if (error.status === 401) show("login");
      else if (error.status === 403) show("denied");
      else { show("login"); message($("#login-message"), error.message); }
    }
  }
  $("#admin-login-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget, button = form.querySelector("button[type=submit]");
    button.disabled = true; message($("#login-message"), "");
    try {
      await api("/api/auth/sign-in/email", {
        method: "POST",
        body: { email: form.elements.email.value.trim(), password: form.elements.password.value }
      });
      form.reset(); await loadSession();
    } catch (error) { message($("#login-message"), error.message); }
    finally { button.disabled = false; }
  });
  async function logout() {
    try { await api("/api/auth/sign-out", { method: "POST", body: {} }); } catch {}
    role = null; show("login");
  }
  $("#logout").addEventListener("click", logout);
  $("#denied-logout").addEventListener("click", logout);
  $("#refresh").addEventListener("click", () => loadDashboard().catch(error => message($("#dashboard-message"), error.message)));
  loadSession();
})();
