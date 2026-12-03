(() => {
  "use strict";
  const API_BASE = window.ARTISANIA_API_BASE ||
    (["localhost", "127.0.0.1"].includes(location.hostname) ? "http://127.0.0.1:8787" : "https://api.artisania.fr");
  const $ = selector => document.querySelector(selector);
  const state = { role: null, user: null };

  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    let body = options.body;
    if (body !== undefined && typeof body !== "string") {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(body);
    }
    const response = await fetch(API_BASE + path, {
      method: options.method || "GET",
      headers,
      body,
      credentials: "include",
      cache: "no-store"
    });
    let payload = {};
    try { payload = await response.json(); } catch {}
    if (!response.ok) {
      const messages = {
        authentication_required: "Connectez-vous pour continuer.",
        platform_access_required: "Aucun rôle de plateforme n'est attribué à ce compte.",
        platform_admin_required: "Cette action est réservée au rôle platform_admin.",
        forbidden: "Votre rôle ne permet pas cette action."
      };
      throw new Error(messages[payload.error] || payload.message || "La demande a échoué (" + response.status + ").");
    }
    return payload;
  }

  function message(element, value, success = false) {
    element.textContent = value || "";
    if (success) element.dataset.state = "success";
    else element.removeAttribute("data-state");
  }

  function showLogin(error = "") {
    $("#admin-login").hidden = false;
    $("#admin-denied").hidden = true;
    $("#admin-dashboard").hidden = true;
    $("#admin-logout").hidden = true;
    $("#admin-role").textContent = "Accès protégé";
    if (error) message($("#admin-login-message"), error);
  }

  function showDenied() {
    $("#admin-login").hidden = true;
    $("#admin-denied").hidden = false;
    $("#admin-dashboard").hidden = true;
    $("#admin-logout").hidden = true;
    $("#admin-role").textContent = "Accès refusé";
  }

  function showDashboard() {
    $("#admin-login").hidden = true;
    $("#admin-denied").hidden = true;
    $("#admin-dashboard").hidden = false;
    $("#admin-logout").hidden = false;
    $("#admin-role").textContent = state.role === "platform_admin" ? "Administrateur plateforme" : "Support · lecture seule";
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium" }).format(date);
  }

  async function loadDashboard() {
    message($("#admin-message"), "Chargement…");
    const [overviewResult, tenantsResult, eventsResult] = await Promise.all([
      api("/api/v1/platform/overview"),
      api("/api/v1/platform/tenants"),
      api("/api/v1/platform/audit-events")
    ]);
    const overview = overviewResult.overview;
    $("#admin-stat-tenants").textContent = overview.tenants;
    $("#admin-stat-users").textContent = overview.active_users;
    $("#admin-stat-requests").textContent = overview.inbound_requests;
    $("#admin-stat-subscriptions").textContent = overview.active_subscriptions;
    renderTenants(tenantsResult.tenants || []);
    renderEvents(eventsResult.events || []);
    message($("#admin-message"), "");
  }

  function renderTenants(tenants) {
    const tbody = $("#admin-tenant-rows");
    tbody.replaceChildren();
    if (!tenants.length) {
      const row = document.createElement("tr"), cell = document.createElement("td");
      cell.colSpan = 6;
      cell.textContent = "Aucune entreprise enregistrée.";
      row.appendChild(cell);
      tbody.appendChild(row);
      return;
    }
    tenants.forEach(tenant => {
      const row = document.createElement("tr");
      const name = document.createElement("td");
      name.className = "tenant-name";
      name.textContent = tenant.name;
      const status = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = "tenant-status" + (tenant.status === "suspended" ? " suspended" : "");
      badge.textContent = tenant.status === "active" ? "Active" : tenant.status === "suspended" ? "Suspendue" : tenant.status;
      status.appendChild(badge);
      const plan = document.createElement("td");
      plan.textContent = tenant.plan_key || "—";
      const members = document.createElement("td");
      members.textContent = String(tenant.member_count || 0);
      const created = document.createElement("td");
      created.textContent = formatDate(tenant.created_at);
      const action = document.createElement("td");
      if (state.role === "platform_admin") {
        const button = document.createElement("button");
        button.className = "button button-quiet tenant-action";
        button.type = "button";
        button.textContent = tenant.status === "suspended" ? "Réactiver" : "Suspendre";
        button.addEventListener("click", () => changeTenantStatus(tenant));
        action.appendChild(button);
      } else {
        action.textContent = "Lecture seule";
      }
      row.append(name, status, plan, members, created, action);
      tbody.appendChild(row);
    });
  }

  function renderEvents(events) {
    const list = $("#admin-audit-list");
    list.replaceChildren();
    if (!events.length) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "Aucune activité enregistrée.";
      list.appendChild(empty);
      return;
    }
    events.forEach(event => {
      const entry = document.createElement("div");
      entry.className = "audit-entry";
      const main = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = event.action || "Action";
      const detail = document.createElement("small");
      detail.textContent = [event.entity_type, event.entity_id, event.tenant_id].filter(Boolean).join(" · ");
      main.append(title, detail);
      const time = document.createElement("time");
      time.textContent = formatDate(event.created_at);
      entry.append(main, time);
      list.appendChild(entry);
    });
  }

  async function changeTenantStatus(tenant) {
    const nextStatus = tenant.status === "suspended" ? "active" : "suspended";
    const verb = nextStatus === "suspended" ? "suspendre" : "réactiver";
    if (!window.confirm("Confirmer : " + verb + " l'espace « " + tenant.name + " » ?")) return;
    try {
      await api("/api/v1/platform/tenants/" + encodeURIComponent(tenant.id) + "/status", {
        method: "PATCH",
        body: { status: nextStatus }
      });
      message($("#admin-message"), "Statut de l'entreprise mis à jour.", true);
      await loadDashboard();
    } catch (error) {
      message($("#admin-message"), error.message);
    }
  }

  async function verifyPlatformAccess() {
    const result = await api("/api/v1/platform/me");
    state.user = result.user;
    state.role = result.role;
    showDashboard();
    await loadDashboard();
  }

  $("#admin-login-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    message($("#admin-login-message"), "");
    try {
      await api("/api/auth/sign-in/email", {
        method: "POST",
        body: { email: form.elements.email.value.trim(), password: form.elements.password.value }
      });
      form.reset();
      await verifyPlatformAccess();
    } catch (error) {
      if (error.message.includes("rôle de plateforme")) showDenied();
      else message($("#admin-login-message"), error.message);
    } finally {
      button.disabled = false;
    }
  });

  async function signOut() {
    try { await api("/api/auth/sign-out", { method: "POST", body: {} }); } catch {}
    state.role = null;
    state.user = null;
    showLogin("Vous êtes déconnecté.");
  }

  $("#admin-logout").addEventListener("click", signOut);
  $("#denied-logout").addEventListener("click", signOut);
  $("#admin-refresh").addEventListener("click", () => loadDashboard().catch(error => message($("#admin-message"), error.message)));

  verifyPlatformAccess().catch(error => {
    if (error.message.includes("rôle de plateforme")) showDenied();
    else showLogin();
  });
})();
