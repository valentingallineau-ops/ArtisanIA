(() => {
  "use strict";

  const API_BASE = window.ARTISANIA_API_BASE ||
    (["localhost", "127.0.0.1"].includes(location.hostname) ? "http://127.0.0.1:8787" : "https://api.artisania.fr");
  const $ = selector => document.querySelector(selector);
  const state = { user: null, tenants: [], tenant: null, cache: {}, view: "overview" };
  let invitationNotice = "";

  const resources = {
    clients: {
      title: "Clients", description: "Les personnes et entreprises que vous accompagnez.", key: "clients",
      fields: [
        { name: "name", label: "Nom du client", required: true, maxLength: 160 },
        { name: "phone", label: "Téléphone", type: "tel", maxLength: 80 },
        { name: "email", label: "Email", type: "email", maxLength: 254 },
        { name: "address", label: "Adresse", maxLength: 500 },
        { name: "notes", label: "Notes", type: "textarea", maxLength: 5000 }
      ],
      heading: item => item.name,
      detail: item => [item.phone, item.email, item.address].filter(Boolean).join(" · "),
      tags: item => []
    },
    prospects: {
      title: "Prospects", description: "Vos nouvelles opportunités et leur suivi commercial.", key: "prospects",
      fields: [
        { name: "name", label: "Nom du prospect", required: true, maxLength: 160 },
        { name: "phone", label: "Téléphone", type: "tel", maxLength: 80 },
        { name: "email", label: "Email", type: "email", maxLength: 254 },
        { name: "need", label: "Besoin exprimé", type: "textarea", maxLength: 5000 },
        { name: "status", label: "Statut", type: "select", options: ["nouveau", "à_contacter", "en_cours", "devis_envoyé"], value: "nouveau" }
      ],
      heading: item => item.name,
      detail: item => item.need || [item.phone, item.email].filter(Boolean).join(" · "),
      tags: item => [item.status, item.next_contact_at].filter(Boolean)
    },
    jobs: {
      title: "Chantiers", description: "Les chantiers et projets rattachés à votre entreprise.", key: "jobs",
      fields: [
        { name: "title", label: "Nom du chantier", required: true, maxLength: 200 },
        { name: "client_id", label: "Client associé", type: "relation", resource: "clients" },
        { name: "address", label: "Adresse du chantier", maxLength: 500 },
        { name: "status", label: "Statut", type: "select", options: ["à_planifier", "en_cours", "termine", "en_attente"], value: "à_planifier" },
        { name: "start_date", label: "Date de début", type: "date" },
        { name: "end_date", label: "Date de fin", type: "date" },
        { name: "notes", label: "Notes", type: "textarea", maxLength: 5000 }
      ],
      heading: item => item.title,
      detail: item => item.address || "Chantier",
      tags: item => [item.status, item.start_date].filter(Boolean)
    },
    tasks: {
      title: "Tâches", description: "Les actions à réaliser et leurs échéances.", key: "tasks",
      fields: [
        { name: "title", label: "Action à réaliser", required: true, maxLength: 200 },
        { name: "client_id", label: "Client associé", type: "relation", resource: "clients" },
        { name: "job_id", label: "Chantier associé", type: "relation", resource: "jobs" },
        { name: "due_date", label: "Échéance", type: "date" },
        { name: "priority", label: "Priorité", type: "select", options: ["basse", "normale", "haute", "urgente"], value: "normale" },
        { name: "status", label: "Statut", type: "select", options: ["à_faire", "en_cours", "terminee"], value: "à_faire" },
        { name: "notes", label: "Détail", type: "textarea", maxLength: 5000 }
      ],
      heading: item => item.title,
      detail: item => item.notes || "Action",
      tags: item => [item.priority, item.due_date, item.status].filter(Boolean)
    },
    "inbound-requests": {
      title: "Demandes reçues", description: "Les demandes manuelles et les contacts de votre site.", key: "requests",
      fields: [
        { name: "name", label: "Nom du contact", required: true, maxLength: 160 },
        { name: "phone", label: "Téléphone", type: "tel", maxLength: 100 },
        { name: "email", label: "Email", type: "email", maxLength: 254 },
        { name: "city", label: "Ville", maxLength: 120 },
        { name: "subject", label: "Objet", maxLength: 160 },
        { name: "message", label: "Demande", type: "textarea", required: true, maxLength: 10000 },
        { name: "source", label: "Origine", type: "select", options: ["manual", "telephone", "email", "site"], value: "manual" },
        { name: "priority", label: "Priorité", type: "select", options: ["basse", "normale", "haute", "urgent"], value: "normale" },
        { name: "status", label: "Statut", type: "select", options: ["nouveau", "à_traiter", "en_cours", "terminé"], value: "nouveau" }
      ],
      heading: item => item.name,
      detail: item => item.message || item.subject || "Demande entrante",
      tags: item => [item.source, item.priority, item.status].filter(Boolean)
    },
    "calendar-events": {
      title: "Agenda", description: "Les rendez-vous et événements de l'entreprise.", key: "events",
      fields: [
        { name: "title", label: "Intitulé", required: true, maxLength: 200 },
        { name: "client_id", label: "Client associé", type: "relation", resource: "clients" },
        { name: "job_id", label: "Chantier associé", type: "relation", resource: "jobs" },
        { name: "event_date", label: "Date", type: "date" },
        { name: "event_time", label: "Heure", type: "time" },
        { name: "place", label: "Lieu", maxLength: 500 },
        { name: "notes", label: "Notes", type: "textarea", maxLength: 5000 }
      ],
      heading: item => item.title,
      detail: item => [item.event_date, item.event_time, item.place].filter(Boolean).join(" · "),
      tags: item => [item.status].filter(Boolean)
    },
    suppliers: {
      title: "Fournisseurs", description: "Vos partenaires et contacts d'approvisionnement.", key: "suppliers",
      fields: [
        { name: "name", label: "Nom du fournisseur", required: true, maxLength: 160 },
        { name: "category", label: "Catégorie", maxLength: 120 },
        { name: "contact", label: "Contact", maxLength: 120 },
        { name: "phone", label: "Téléphone", type: "tel", maxLength: 80 },
        { name: "email", label: "Email", type: "email", maxLength: 254 },
        { name: "website", label: "Site internet", maxLength: 500 }
      ],
      heading: item => item.name,
      detail: item => [item.category, item.phone, item.email].filter(Boolean).join(" · "),
      tags: item => []
    },
    invoices: {
      title: "Factures", description: "Les factures enregistrées dans votre espace.", key: "invoices",
      fields: [
        { name: "invoice_number", label: "Numéro de facture", required: true, maxLength: 100 },
        { name: "client_id", label: "Client", type: "relation", resource: "clients" },
        { name: "invoice_date", label: "Date de facture", type: "date" },
        { name: "due_date", label: "Date d'échéance", type: "date" },
        { name: "amount_eur", label: "Montant TTC (€)", type: "number", required: true, min: "0", step: "0.01" },
        { name: "status", label: "Statut", type: "select", options: ["brouillon", "envoyée", "payée", "en_retard"], value: "brouillon" },
        { name: "notes", label: "Notes", type: "textarea", maxLength: 5000 }
      ],
      heading: item => item.invoice_number || "Facture",
      detail: item => item.client_id ? "Facture liée à un client" : "Facture entreprise",
      tags: item => [item.status, item.due_date, money(item.amount_cents)].filter(Boolean)
    },
    expenses: {
      title: "Dépenses", description: "Les dépenses et achats de votre entreprise.", key: "expenses",
      fields: [
        { name: "title", label: "Libellé", required: true, maxLength: 200 },
        { name: "supplier_id", label: "Fournisseur", type: "relation", resource: "suppliers" },
        { name: "expense_date", label: "Date", type: "date" },
        { name: "category", label: "Catégorie", maxLength: 500 },
        { name: "amount_eur", label: "Montant (€)", type: "number", required: true, min: "0", step: "0.01" },
        { name: "status", label: "Statut", type: "select", options: ["à_payer", "payée", "prévue"], value: "à_payer" },
        { name: "notes", label: "Notes", type: "textarea", maxLength: 5000 }
      ],
      heading: item => item.title,
      detail: item => item.category || item.expense_date || "Dépense",
      tags: item => [item.status, money(item.amount_cents)].filter(Boolean)
    },
    communications: {
      title: "Communications", description: "L'historique des échanges et les prochaines relances.", key: "communications",
      fields: [
        { name: "client_id", label: "Client associé", type: "relation", resource: "clients" },
        { name: "contact_name_snapshot", label: "Nom du contact", maxLength: 1000 },
        { name: "communication_type", label: "Canal", type: "select", required: true, options: ["appel", "email", "sms", "rencontre", "autre"], value: "appel" },
        { name: "communication_date", label: "Date de l'échange", type: "date" },
        { name: "subject", label: "Objet", maxLength: 1000 },
        { name: "body", label: "Compte rendu", type: "textarea", maxLength: 10000 },
        { name: "follow_up_date", label: "Date de relance", type: "date" },
        { name: "follow_up_done", label: "Relance déjà effectuée", type: "checkbox", value: false }
      ],
      heading: item => item.subject || item.communication_type || "Échange",
      detail: item => item.contact_name_snapshot || "Échange enregistré",
      tags: item => [item.communication_type, item.communication_date, item.follow_up_date].filter(Boolean)
    },
    documents: {
      title: "Documents", description: "Les documents et justificatifs conservés dans l'espace privé de votre entreprise.", key: "documents",
      fields: null,
      heading: item => item.name || "Document",
      detail: item => [item.category, item.document_date, formatBytes(item.size_bytes)].filter(Boolean).join(" · "),
      tags: item => [item.storage_status === "stored" ? "Stocké en privé" : "Fichier indisponible"].concat(item.created_at ? [formatDate(item.created_at)] : [])
    },
    "widget-installations": {
      title: "Agent de contact", description: "Préparez le widget de contact de votre site internet.", key: "widgets",
      fields: [
        { name: "label", label: "Nom de l'installation", required: true, maxLength: 80, value: "Site principal" },
        { name: "allowed_origins", label: "Domaines autorisés (une origine par ligne)", type: "textarea", required: true, placeholder: "https://www.mon-atelier.fr", maxLength: 2000 }
      ],
      heading: item => item.label || "Widget",
      detail: item => (item.allowed_origins || []).join(" · "),
      tags: item => [item.status]
    }
  };

  function formatBytes(value) {
    if (!Number.isFinite(Number(value)) || Number(value) < 0) return "";
    const bytes = Number(value);
    if (bytes < 1024) return bytes + " o";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1).replace(".", ",") + " Ko";
    return (bytes / (1024 * 1024)).toFixed(1).replace(".", ",") + " Mo";
  }

  function formatDate(value) {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium" }).format(date);
  }

  async function downloadDocument(item) {
    const url = API_BASE + "/api/v1/tenants/" + encodeURIComponent(state.tenant.id) +
      "/documents/" + encodeURIComponent(item.id) + "/content";
    try {
      const response = await fetch(url, { credentials: "include", cache: "no-store" });
      if (!response.ok) throw new Error(response.status === 404 ? "Document indisponible ou accès refusé." : "Téléchargement impossible (" + response.status + ").");
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = item.name || "document";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
      showMessage($("#workspace-message"), "Téléchargement du document lancé.", true);
    } catch (error) {
      showMessage($("#workspace-message"), error.message);
    }
  }

  function money(cents) {
    if (!Number.isSafeInteger(cents)) return "";
    return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100);
  }

  function canonicalJSON(value) {
    if (Array.isArray(value)) return "[" + value.map(canonicalJSON).join(",") + "]";
    if (value && typeof value === "object") {
      return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalJSON(value[key])).join(",") + "}";
    }
    return JSON.stringify(value);
  }

  async function sha256Hex(value) {
    const bytes = new TextEncoder().encode(typeof value === "string" ? value : canonicalJSON(value));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  }

  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    let body = options.body;
    const isBinaryBody = body instanceof ArrayBuffer || ArrayBuffer.isView(body);
    if (body !== undefined && typeof body !== "string" && !isBinaryBody) {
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
        authentication_required: "Votre session n'est plus active. Reconnectez-vous.",
        signups_disabled: "Les inscriptions sont fermées pendant cette phase de test.",
        invalid_email_or_password: "Email ou mot de passe incorrect.",
        invalid_credentials: "Email ou mot de passe incorrect.",
        forbidden: "Votre rôle ne permet pas cette action.",
        owner_required: "Seul le propriétaire de l’entreprise peut gérer les invitations et les accès.",
        verified_email_required: "Vérifiez votre adresse email avant d’accepter une invitation.",
        invitation_invalid_or_expired: "Ce lien d’invitation est invalide, révoqué ou expiré.",
        member_already_exists: "Cette personne fait déjà partie de l’entreprise.",
        invitation_already_pending: "Une invitation est déjà en attente pour cette adresse email.",
        not_found: "Cet élément n'est pas accessible dans cet espace.",
        rate_limit_exceeded: "Trop de tentatives. Réessayez plus tard.",
        migration_admin_required: "Seul le propriétaire ou un administrateur de l'entreprise peut lancer la migration.",
        migration_plan_not_ready: "Le plan de migration n'est pas validé ; aucune donnée n'a été importée.",
        migration_batch_checksum_mismatch: "Le contrôle d'intégrité d'un lot a échoué. Ce lot n'a pas été enregistré.",
        migration_batch_number_conflict: "Un numéro de lot a déjà été utilisé avec un contenu différent.",
        migration_collection_count_exceeded: "Le nombre de fiches dépasse celui de l'aperçu confirmé.",
        migration_identity_type_conflict: "Un identifiant historique est déjà associé à un autre type de fiche.",
        migration_batch_write_failed: "L'enregistrement du lot a échoué. La transaction a été annulée.",
        migration_job_not_executable: "Ce dossier n'est pas dans un état permettant le transfert.",
        migration_relation_not_ready: "Un chantier référence un client qui n'a pas encore été importé. Le lot n'a pas été enregistré."
      };
      if (payload.error === "invalid_migration_record" && Array.isArray(payload.reasons)) {
        throw new Error("Certaines fiches ne respectent pas les règles d'import : " + payload.reasons.filter(Boolean).join(", "));
      }
      throw new Error(messages[payload.error] || payload.message || "La demande n'a pas abouti (" + response.status + ").");
    }
    return payload;
  }

  function showMessage(element, message, success = false) {
    element.textContent = message || "";
    if (success) element.dataset.state = "success";
    else element.removeAttribute("data-state");
  }

  function showLogin(message = "") {
    $("#login-view").hidden = false;
    $("#onboarding-view").hidden = true;
    $("#workspace-view").hidden = true;
    $("#logout-button").hidden = true;
    $("#connection-state").textContent = "Connexion à l'espace";
    if (message) showMessage($("#login-message"), message);
  }

  function showOnboarding() {
    $("#login-view").hidden = true;
    $("#onboarding-view").hidden = false;
    $("#workspace-view").hidden = true;
    $("#logout-button").hidden = false;
  }

  function showWorkspace() {
    $("#login-view").hidden = true;
    $("#onboarding-view").hidden = true;
    $("#workspace-view").hidden = false;
    $("#logout-button").hidden = false;
    $("#connection-state").textContent = "Session active";
    $("#user-email").textContent = state.user?.email || "Compte connecté";
    const tenants = state.tenants || [];
    const switcher = $("#tenant-switcher");
    switcher.innerHTML = "";
    if (tenants.length > 1) {
      tenants.forEach(tenant => {
        const option = document.createElement("option");
        option.value = tenant.id;
        option.textContent = tenant.name;
        switcher.appendChild(option);
      });
      switcher.hidden = false;
      switcher.value = state.tenant.id;
    } else {
      switcher.hidden = true;
    }
    $("#company-name").textContent = state.tenant.name;
    $("#company-avatar").textContent = (state.tenant.name || "A").trim().charAt(0).toUpperCase();
    const subscriptionLabels = { free: "Sans facturation", trial: "Période d’essai", active: "Actif", paused: "En pause", cancelled: "Résilié", past_due: "Paiement à régulariser" };
    $("#company-plan").textContent = [state.tenant.planLabel || "Offre gratuite", subscriptionLabels[state.tenant.subscriptionStatus] || state.tenant.subscriptionStatus || "État inconnu"].join(" · ");
  }

  async function loadSession() {
    const me = await api("/api/v1/me");
    state.user = me.user;
    let acceptedInvitationTenant = null;
    const params = new URLSearchParams(location.hash.startsWith("#") ? location.hash.slice(1) : location.hash);
    const invitationToken = params.get("invitation");
    const invitationTenant = params.get("tenant");
    if (invitationToken && invitationTenant) {
      try {
        await api("/api/v1/tenants/" + encodeURIComponent(invitationTenant) + "/invitations/accept", {
          method: "POST", body: { token: invitationToken }
        });
        acceptedInvitationTenant = invitationTenant;
        invitationNotice = "Invitation acceptée. Vous avez maintenant accès à cette entreprise.";
      } catch (error) {
        invitationNotice = error.message + " Si vous utilisez une autre adresse email, déconnectez-vous puis ouvrez à nouveau le lien avec le compte invité.";
      } finally {
        history.replaceState(null, "", location.pathname);
      }
    }
    const result = await api("/api/v1/tenants");
    state.tenants = result.tenants || [];
    if (!state.tenants.length) {
      showOnboarding();
      if (invitationNotice) showMessage($("#company-message"), invitationNotice);
      return;
    }
    state.tenant = state.tenants.find(item => item.id === acceptedInvitationTenant) || state.tenants[0];
    showWorkspace();
    await setView(acceptedInvitationTenant ? "team" : "overview");
    if (invitationNotice && !acceptedInvitationTenant) showMessage($("#workspace-message"), invitationNotice);
  }

  function setTenant(tenantId) {
    const tenant = state.tenants.find(item => item.id === tenantId);
    if (!tenant) return;
    state.tenant = tenant;
    state.cache = {};
    showWorkspace();
    setView("overview");
  }

  function setView(view) {
    state.view = view;
    document.querySelectorAll(".nav-link").forEach(button => button.classList.toggle("active", button.dataset.view === view));
    const overview = view === "overview";
    const migration = view === "migration";
    const companySettings = view === "company-settings";
    const team = view === "team";
    $("#overview-content").hidden = !overview;
    $("#resource-content").hidden = overview || migration || companySettings || team;
    $("#migration-content").hidden = !migration;
    $("#company-settings-content").hidden = !companySettings;
    $("#team-content").hidden = !team;
    const config = resources[view];
    $("#view-title").textContent = overview ? "Vue d'ensemble" : migration ? "Migration V1–V6" : companySettings ? "Profil de l'entreprise" : team ? "Équipe et accès" : config?.title || "Espace";
    $("#view-description").textContent = overview ? "Les informations importantes de votre entreprise." : migration ? "Préparez vos données locales sans les transférer." : companySettings ? "Les coordonnées et informations administratives de votre entreprise." : team ? "Consultez les membres et gérez leurs autorisations." : config?.description || "";
    $("#view-eyebrow").textContent = overview ? "VOTRE ACTIVITÉ" : migration ? "PRÉPARER LA TRANSITION" : companySettings ? "PARAMÈTRES ENTREPRISE" : team ? "COLLABORATION" : "GESTION DE L'ENTREPRISE";
    $("#create-record-button").hidden = !(config && config.fields);
    if (overview) return loadOverview();
    if (migration) return;
    if (companySettings) return loadCompanySettings();
    if (team) return loadTeam();
    return loadResource(view);
  }


  async function buildMigrationPlan(files = []) {
    const normalizer = window.ArtisanIAMigrationNormalizerV7;
    if (!normalizer) return null;
    const localStorageData = {};
    const localStorageOrigins = {};
    for (const key of Object.values(normalizer.KEY)) {
      try {
        const value = window.localStorage.getItem(key);
        if (value != null) {
          localStorageData[key] = value;
          localStorageOrigins[key] = "local";
        }
      } catch (_) {}
    }

    const sourceConflicts = [];
    const noteConflict = (key, source, prioritySource) => {
      if (!sourceConflicts.some(item => item.key === key && item.source === source)) {
        sourceConflicts.push({ key, source, prioritySource });
      }
    };
    const registerFileSource = (key, rawValue, source) => {
      if (localStorageData[key] == null) {
        localStorageData[key] = rawValue;
        localStorageOrigins[key] = "file";
      } else if (localStorageData[key] !== rawValue) {
        noteConflict(key, source, localStorageOrigins[key] === "local"
          ? "le stockage local de cet appareil"
          : "le premier fichier sélectionné");
      }
    };

    let fullBackup = null;
    let documents = [];
    let documentsTrash = [];
    let documentsIncluded = false;
    for (const file of files) {
      if (!file || typeof file.text !== "function" || Number(file.size || 0) > 125 * 1024 * 1024) continue;
      try {
        const payload = JSON.parse(await file.text());
        const sourceName = file.name || "Fichier sélectionné";
        if (payload && payload.format === "artisania-v1-v6-full-backup" && payload.version === 1) {
          if (fullBackup) {
            const previousContent = {
              localStorage: fullBackup.localStorage || {},
              documents: fullBackup.documents || [],
              documentsTrash: fullBackup.documentsTrash || []
            };
            const nextContent = {
              localStorage: payload.localStorage || {},
              documents: payload.documents || [],
              documentsTrash: payload.documentsTrash || []
            };
            if (JSON.stringify(previousContent) !== JSON.stringify(nextContent)) {
              noteConflict("plusieurs sauvegardes complètes", sourceName, "la première sauvegarde complète sélectionnée");
            }
          } else {
            fullBackup = payload;
          }
          continue;
        }
        if (payload && payload.v === 1 && Array.isArray(payload.quotes) && Array.isArray(payload.prices)) {
          registerFileSource(normalizer.KEY.v1, JSON.stringify(payload), sourceName);
        } else if (payload && payload.version === 2 && Array.isArray(payload.clients)) {
          registerFileSource(normalizer.KEY.business, JSON.stringify(payload), sourceName);
        } else if (payload && payload.version === 1 && Array.isArray(payload.requests)) {
          registerFileSource(normalizer.KEY.contact, JSON.stringify(payload), sourceName);
        } else if (payload && payload.format === "artisania-documents-v4" && payload.version === 1 && Array.isArray(payload.documents)) {
          if (documentsIncluded && JSON.stringify(documents) !== JSON.stringify(payload.documents)) {
            noteConflict("documents V4", sourceName);
          } else {
            documents = payload.documents;
            documentsIncluded = true;
          }
        }
      } catch (_) {}
    }

    let backup;
    if (fullBackup) {
      const mergedStorage = { ...(fullBackup.localStorage || {}) };
      Object.entries(localStorageData).forEach(([key, value]) => {
        if (typeof mergedStorage[key] === "string" && mergedStorage[key] !== value) {
          noteConflict(key, "Sauvegarde complète V1–V6", localStorageOrigins[key] === "local"
            ? "le stockage local de cet appareil"
            : "les fichiers sélectionnés précédemment");
        }
        mergedStorage[key] = value;
      });
      const fullDocuments = Array.isArray(fullBackup.documents) ? fullBackup.documents : [];
      const fullTrash = Array.isArray(fullBackup.documentsTrash) ? fullBackup.documentsTrash : [];
      if (documentsIncluded && fullDocuments.length && JSON.stringify(fullDocuments) !== JSON.stringify(documents)) {
        noteConflict("documents V4", "Export documentaire séparé", "la sauvegarde complète V1–V6");
      }
      backup = {
        ...fullBackup,
        localStorage: mergedStorage,
        documents: fullDocuments.length ? fullDocuments : documents,
        documentsTrash: fullTrash
      };
    } else {
      backup = {
        format: "artisania-v1-v6-full-backup",
        version: 1,
        localStorage: localStorageData,
        documents,
        documentsTrash,
        manifest: { documentsStatus: documentsIncluded ? "included" : "not_inspected" }
      };
    }

    if (!Object.keys(backup.localStorage || {}).length && !backup.documents.length && !backup.documentsTrash.length) return null;
    const plan = normalizer.createPlan(backup);
    if (sourceConflicts.length) {
      sourceConflicts.forEach(conflict => {
        plan.issues.push({
          level: "warning",
          source: conflict.source,
          collection: conflict.key,
          message: "Plusieurs sources contiennent des données différentes pour cette collection. La source prioritaire de cet aperçu est " + conflict.prioritySource + " ; l'autre source n'est pas fusionnée. Arbitrage obligatoire avant tout transfert."
        });
      });
      plan.warningCount += sourceConflicts.length;
      plan.requiresReview = true;
      plan.readyForImport = false;
      plan.sourceConflicts = sourceConflicts;
    }
    return plan;
  }

  function renderMigrationNormalization(plan, report) {
    const container = $("#migration-normalization");
    if (!container) return;
    container.replaceChildren();
    if (!plan) return;

    const heading = document.createElement("h3");
    heading.textContent = "Conversion préparatoire des données";
    container.appendChild(heading);

    const status = document.createElement("p");
    status.id = "migration-normalization-status";
    status.textContent = plan.errorCount
      ? plan.errorCount + " erreur(s) bloquante(s) — données à corriger avant tout import."
      : plan.sourceConflicts?.length
        ? "Conflit(s) entre sources détecté(s) — arbitrage obligatoire avant tout transfert."
        : plan.requiresReview
          ? "Aucune erreur bloquante, mais des avertissements nécessitent une revue avant transfert."
          : "Aucune erreur bloquante détectée par le convertisseur. Vérification humaine encore nécessaire.";
    container.appendChild(status);

    const summary = document.createElement("p");
    summary.textContent = Object.values(plan.stats).reduce((sum, value) => sum + (Number(value) || 0), 0) +
      " élément(s) préparé(s) · " + plan.errorCount + " erreur(s) · " + plan.warningCount +
      " avertissement(s) · " + (plan.stats.excludedExamples || 0) + " devis d'exemple exclus.";
    container.appendChild(summary);

    const labels = {
      priceItems: "Tarifs", clients: "Clients", prospects: "Prospects", jobs: "Chantiers",
      tasks: "Tâches", taskActions: "Actions de tâches", calendarEvents: "Événements",
      notes: "Notes", quotes: "Devis", quoteLines: "Lignes de devis", invoices: "Factures",
      invoicePayments: "Paiements", expenses: "Dépenses", suppliers: "Fournisseurs",
      materials: "Matériaux", purchaseLists: "Listes d'achat", purchaseListLines: "Lignes de listes",
      purchaseOrders: "Commandes", purchaseOrderLines: "Lignes de commandes",
      communications: "Communications", communicationTemplates: "Modèles",
      bankTransactions: "Transactions bancaires", inboundRequests: "Demandes entrantes",
      documents: "Documents", brainEntities: "Éléments de mémoire", brainLinks: "Liens de mémoire"
    };
    const list = document.createElement("ul");
    Object.entries(labels).forEach(([key, label]) => {
      const count = Number(plan.stats[key]) || 0;
      if (!count) return;
      const item = document.createElement("li");
      item.textContent = label + " : " + count;
      list.appendChild(item);
    });
    container.appendChild(list);

    const extra = document.createElement("p");
    extra.textContent = "Entreprise : " + (plan.stats.companySettings || 0) +
      " · Paramètres de l'agent : " + (plan.stats.agentSettings || 0) +
      " · Fichiers documentaires présents : " + (plan.stats.documentBlobs || 0) +
      ". Aucun identifiant cloud n'est créé et aucune donnée n'est transférée.";
    container.appendChild(extra);

    const localDocsMissing = report &&
      ((Number(report.counts.documents) || 0) > (Number(plan.stats.documents) || 0) ||
       (Number(report.counts.documentsTrash) || 0) > (Number(plan.stats.documentsTrash) || 0));
    if (localDocsMissing) {
      const note = document.createElement("p");
      note.textContent = "Des documents IndexedDB sont détectés mais ne figurent pas dans ce plan. Utilisez l'export complet V1–V6 pour inclure leurs fichiers originaux et la corbeille.";
      container.appendChild(note);
    }

    if (plan.issues.length) {
      const issueList = document.createElement("ul");
      plan.issues.forEach(issue => {
        const item = document.createElement("li");
        item.textContent = "[" + issue.level.toUpperCase() + "] " +
          (issue.source || "Source") + (issue.collection ? " · " + issue.collection : "") +
          " — " + issue.message;
        issueList.appendChild(item);
      });
      container.appendChild(issueList);
    }
  }

  async function runMigrationScan(files = []) {
    const message = $("#migration-message");
    const summary = $("#migration-summary");
    const rows = $("#migration-table-body");
    const diagnostics = $("#migration-diagnostics");
    const transferButton = $("#migration-transfer-button");
    transferButton.hidden = true;
    transferButton.disabled = true;
    transferButton.textContent = "Transférer les clients et prospects";
    showMessage($("#migration-transfer-status"), "");
    window.artisaniaLastMigrationPlan = null;
    summary.hidden = true;
    rows.replaceChildren();
    diagnostics.replaceChildren();
    $("#migration-total").textContent = "—";
    $("#migration-file-name").textContent = "";
    if (!window.ArtisanIAMigrationV7) {
      showMessage(message, "Le module d'analyse des anciennes données n'a pas pu être chargé.");
      return;
    }
    try {
      const report = await window.ArtisanIAMigrationV7.scan({
        storage: window.localStorage,
        indexedDB: window.indexedDB,
        files
      });
      window.artisaniaLastMigrationPreview = report;
      window.artisaniaLastMigrationPreviewAt = new Date().toISOString();

      window.ArtisanIAMigrationV7.COLLECTIONS.forEach(([key, label]) => {
        const row = document.createElement("tr");
        const title = document.createElement("td");
        const number = document.createElement("td");
        title.textContent = label;
        number.id = "migration-count-" + key;
        number.textContent = String(report.counts[key] || 0);
        row.append(title, number);
        rows.appendChild(row);
      });

      $("#migration-count-company").textContent = report.companyFound ? "1" : "0";
      $("#migration-total").textContent = String(report.total);
      $("#migration-file-name").textContent = report.sources.length
        ? report.sources.length + " source(s) détectée(s)"
        : "Aucune source détectée";
      $("#migration-version").textContent = "V1 à V6";
      summary.hidden = false;

      const sourceHeading = document.createElement("h3");
      sourceHeading.textContent = "Sources reconnues";
      diagnostics.appendChild(sourceHeading);
      const sourceList = document.createElement("ul");
      report.sources.forEach(source => {
        const item = document.createElement("li");
        item.textContent = source.kind + " — " + source.name + " (" + source.items + " élément(s))";
        sourceList.appendChild(item);
      });
      if (!report.sources.length) {
        const item = document.createElement("li");
        item.textContent = "Aucun stockage V1–V6 connu n'a été trouvé dans cet environnement.";
        sourceList.appendChild(item);
      }
      diagnostics.appendChild(sourceList);

      const info = document.createElement("p");
      info.textContent = "Doublons techniques repérés : " + report.duplicateCopies +
        " copie(s) · Prospects déjà liés à une demande V6 : " + report.linkedAgentProspects +
        " · Taille des documents détectés : " + (report.documentBytes / (1024 * 1024)).toFixed(2) + " Mo.";
      diagnostics.appendChild(info);

      const issueHeading = document.createElement("h3");
      issueHeading.textContent = "Contrôles à examiner (" + report.errorCount + " erreur(s), " + report.warningCount + " avertissement(s))";
      diagnostics.appendChild(issueHeading);
      if (report.issues.length) {
        const issueList = document.createElement("ul");
        report.issues.forEach(issue => {
          const item = document.createElement("li");
          item.textContent = "[" + issue.level.toUpperCase() + "] " +
            (issue.source || "Source") + (issue.collection ? " · " + issue.collection : "") +
            " — " + issue.message;
          issueList.appendChild(item);
        });
        diagnostics.appendChild(issueList);
      } else {
        const clean = document.createElement("p");
        clean.textContent = "Aucune anomalie de structure détectée dans les sources analysées.";
        diagnostics.appendChild(clean);
      }

      if (report.testKeyPresent) {
        const testNote = document.createElement("p");
        testNote.textContent = "La clé temporaire artisania.test est présente ; elle est exclue de la migration.";
        diagnostics.appendChild(testNote);
      }
      const plan = await buildMigrationPlan(files);
      if (plan) {
        if (report.errorCount > 0) {
          plan.readyForImport = false;
          plan.errorCount = Math.max(Number(plan.errorCount || 0), report.errorCount);
        }
        if (report.warningCount > 0) {
          plan.requiresReview = true;
          plan.warningCount = Math.max(Number(plan.warningCount || 0), report.warningCount);
        }
      }
      window.artisaniaLastMigrationPlan = plan;
      window.artisaniaLastMigrationReport = report;
      renderMigrationNormalization(plan, report);
      const transferable = Boolean(plan && plan.readyForImport && report.errorCount === 0 &&
        ["owner", "admin"].includes(state.tenant?.role) && plan.collections &&
        ["priceItems", "clients", "prospects", "suppliers", "jobs", "tasks", "taskActions", "calendarEvents", "notes", "materials", "purchaseLists", "purchaseListLines", "purchaseOrders", "purchaseOrderLines", "quotes", "quoteLines", "invoices", "invoicePayments", "expenses", "bankTransactions", "communications", "communicationTemplates", "inboundRequests", "brainEntities", "brainLinks", "documents"].some(key => (plan.collections[key] || []).length > 0));
      transferButton.hidden = !transferable;
      transferButton.disabled = !transferable;
      showMessage(message, "Analyse et conversion préparatoire terminées. Aucun transfert n'a été effectué.", true);
    } catch (error) {
      showMessage(message, error.message || "Impossible d'analyser les sources locales.");
    }
  }

  const MIGRATION_RESUME_PREFIX = "artisania.v7.migration.resume.";

  function readMigrationResume(tenantId, planDigest) {
    try {
      const key = MIGRATION_RESUME_PREFIX + tenantId;
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const saved = JSON.parse(raw);
      if (!saved || saved.tenantId !== tenantId || saved.planDigest !== planDigest ||
          typeof saved.id !== "string" || !saved.id) {
        localStorage.removeItem(key);
        return null;
      }
      return saved;
    } catch (_) {
      return null;
    }
  }

  function persistMigrationResume(active) {
    try {
      localStorage.setItem(MIGRATION_RESUME_PREFIX + active.tenantId, JSON.stringify({
        tenantId: active.tenantId,
        id: active.id,
        planDigest: active.planDigest,
        confirmed: active.confirmed === true,
        completed: active.completed === true
      }));
    } catch (_) {
      // The server remains the source of truth; persistence is a convenience for reload recovery.
    }
  }

  async function runMigrationTransfer() {
    const button = $("#migration-transfer-button");
    const status = $("#migration-transfer-status");
    const plan = window.artisaniaLastMigrationPlan;
    const report = window.artisaniaLastMigrationReport;
    if (!state.tenant?.id || !plan?.readyForImport || !plan.collections) {
      showMessage(status, "Aucune préparation valide n'est disponible pour le transfert.");
      return;
    }
    const tenantId = state.tenant.id;
    const digestSource = {
      sourceFormat: plan.sourceFormat,
      sourceVersion: plan.sourceVersion,
      createdAt: plan.createdAt,
      collections: plan.collections,
      companySettings: plan.companySettings,
      agentSettings: plan.agentSettings,
      excludedExamples: plan.excludedExamples,
      issues: plan.issues,
      stats: plan.stats
    };
    const planDigest = await sha256Hex(digestSource);
    let active = window.artisaniaActiveMigrationJob;
    if (!active || active.tenantId !== tenantId || active.planDigest !== planDigest) {
      active = readMigrationResume(tenantId, planDigest);
      window.artisaniaActiveMigrationJob = active;
    }
    if (active?.completed) {
      button.disabled = true;
      button.textContent = "Transfert métier et financier terminé";
      showMessage(status, "Le transfert métier et financier est déjà terminé pour ce plan. Les données locales V1–V6 sont conservées.", true);
      return;
    }

    const clientCount = (plan.collections.clients || []).length;
    const prospectCount = (plan.collections.prospects || []).length;
    const supplierCount = (plan.collections.suppliers || []).length;
    const jobCount = (plan.collections.jobs || []).length;
    const quoteCount = (plan.collections.quotes || []).length;
    const invoiceCount = (plan.collections.invoices || []).length;
    const expenseCount = (plan.collections.expenses || []).length;
    const warningText = plan.requiresReview
      ? "\n\nLe plan contient des avertissements. En confirmant, tu reconnais les avoir examinés."
      : "";
    const prompt = active
      ? "Reprendre le transfert interrompu des données métier et financières ? Les lots déjà enregistrés seront reconnus et ne seront pas dupliqués."
      : "Confirmer le transfert vers l'espace V7 de " + clientCount + " client(s), " +
        prospectCount + " prospect(s), " + supplierCount + " fournisseur(s), " + jobCount +
        " chantier(s), " + quoteCount + " devis, " + invoiceCount + " facture(s) et " +
        expenseCount + " dépense(s) pour l'entreprise « " + state.tenant.name + " » ?\n\n" +
        "Les données locales V1–V6 ne seront ni effacées ni modifiées." + warningText;
    if (!window.confirm(prompt)) return;

    button.disabled = true;
    button.textContent = active ? "Reprise du transfert…" : "Préparation du transfert…";
    showMessage(status, "Préparation du transfert sécurisé…");
    try {
      const base = "/api/v1/tenants/" + encodeURIComponent(tenantId) + "/import-jobs";
      if (!active) {
        const collectionCounts = Object.fromEntries(
          Object.entries(plan.collections).map(([key, rows]) => [key, Array.isArray(rows) ? rows.length : 0])
        );
        const manifest = {
          plan_digest: planDigest,
          ready_for_import: plan.readyForImport === true,
          requires_review: plan.requiresReview === true,
          source_count: Array.isArray(report?.sources) ? report.sources.length : 0,
          document_count: collectionCounts.documents || 0,
          document_blob_count: Array.isArray(plan.documentBlobs) ? plan.documentBlobs.length : 0,
          error_count: Number(plan.errorCount || 0),
          warning_count: Number(plan.warningCount || 0),
          source_conflict_count: Array.isArray(plan.sourceConflicts) ? plan.sourceConflicts.length : 0,
          excluded_examples_count: Array.isArray(plan.excludedExamples) ? plan.excludedExamples.length : 0,
          collection_counts: collectionCounts
        };
        const preview = await api(base, {
          method: "POST",
          body: { source_format: "artisania-v1-v6-full-backup", source_version: "1", manifest }
        });
        active = { tenantId, id: preview.importJob.id, planDigest, confirmed: false, completed: false };
        window.artisaniaActiveMigrationJob = active;
        persistMigrationResume(active);
      }
      if (!active.confirmed) {
        await api(base + "/" + encodeURIComponent(active.id) + "/confirm", {
          method: "POST",
          body: {
            confirm_import: true,
            plan_digest: planDigest,
            review_acknowledged: plan.requiresReview === true
          }
        });
        active.confirmed = true;
        persistMigrationResume(active);
      }

      let batchNumber = 1;
      const totals = Object.fromEntries(["priceItems", "clients", "prospects", "suppliers", "jobs", "tasks", "taskActions", "calendarEvents", "notes", "materials", "purchaseLists", "purchaseListLines", "purchaseOrders", "purchaseOrderLines", "quotes", "quoteLines", "invoices", "invoicePayments", "expenses", "bankTransactions", "communications", "communicationTemplates", "inboundRequests", "brainEntities", "brainLinks", "documents"].map(key => [key, { imported: 0, skipped: 0 }]));
      for (const collection of ["priceItems", "clients", "prospects", "suppliers", "jobs", "tasks", "taskActions", "calendarEvents", "notes", "materials", "purchaseLists", "purchaseListLines", "purchaseOrders", "purchaseOrderLines", "quotes", "quoteLines", "invoices", "invoicePayments", "expenses", "bankTransactions", "communications", "communicationTemplates", "inboundRequests", "brainEntities", "brainLinks", "documents"]) {
        const records = plan.collections[collection] || [];
        if (collection === "documents") {
          const blobs = Array.isArray(plan.documentBlobs) ? plan.documentBlobs : [];
          const blobByIdentity = new Map(blobs.map(blob => [blob.source_key + "|" + blob.legacy_id, blob]));
          for (const record of records) {
            const blob = blobByIdentity.get(record.source_key + "|" + record.legacy_id);
            if (!blob) continue;
            const binary = atob(blob.base64);
            const bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
            const uploaded = await api(base + "/" + encodeURIComponent(active.id) + "/document-blobs", {
              method: "POST",
              headers: {
                "Content-Type": "application/octet-stream",
                "X-Migration-Legacy-Id": encodeURIComponent(blob.legacy_id),
                "X-Migration-Source-Key": blob.source_key,
                "X-Migration-Size-Bytes": String(blob.size_bytes),
                "X-Migration-SHA256": blob.sha256 || "",
                "X-Migration-Mime-Type": record.mime_type || "application/octet-stream"
              },
              body: bytes
            });
            record.sha256 = uploaded.sha256;
            record.size_bytes = uploaded.size_bytes;
          }
        }
        for (let offset = 0; offset < records.length; offset += 4) {
          const chunk = records.slice(offset, offset + 4);
          const result = await api(base + "/" + encodeURIComponent(active.id) + "/batches", {
            method: "POST",
            body: {
              collection,
              batch_number: batchNumber++,
              records: chunk,
              checksum_sha256: await sha256Hex(chunk)
            }
          });
          totals[collection].imported += Number(result.batch?.imported_records || 0);
          totals[collection].skipped += Number(result.batch?.skipped_records || 0);
        }
      }

      const importedTotal = Object.values(totals).reduce((sum, value) => sum + value.imported, 0);
      const skippedTotal = Object.values(totals).reduce((sum, value) => sum + value.skipped, 0);
      const remaining = Object.entries(plan.collections).filter(([key, rows]) =>
        !["priceItems", "clients", "prospects", "suppliers", "jobs", "tasks", "taskActions", "calendarEvents", "notes", "materials", "purchaseLists", "purchaseListLines", "purchaseOrders", "purchaseOrderLines", "quotes", "quoteLines", "invoices", "invoicePayments", "expenses", "bankTransactions", "communications", "communicationTemplates", "inboundRequests", "brainEntities", "brainLinks", "documents"].includes(key) && Array.isArray(rows) && rows.length > 0
      ).reduce((sum, [, rows]) => sum + rows.length, 0);
      button.textContent = "Transfert métier et financier terminé";
      button.disabled = true;
      showMessage(status,
        importedTotal + " fiche(s) importée(s), " + skippedTotal +
        " déjà présentes et non dupliquées. " +
        (remaining ? remaining + " autre(s) élément(s) restent à migrer dans les prochaines étapes." :
          "Les clients, prospects, fournisseurs, chantiers, tâches, catalogues, achats, devis, factures, paiements, dépenses, mouvements bancaires, communications, demandes entrantes, mémoire et documents sont maintenant dans l'espace V7.") +
        " Les données locales V1–V6 sont conservées.", true);
      active.completed = true;
      persistMigrationResume(active);
    } catch (error) {
      button.disabled = false;
      button.textContent = "Reprendre le transfert interrompu";
      showMessage(status,
        (error.message || "Le transfert a été interrompu.") +
        " Le dossier et les lots déjà enregistrés sont conservés ; relancer reprendra sans dupliquer les lots terminés.");
    }
  }



  async function loadTeam() {
    const list=$("#team-list"), status=$("#team-message");
    const invitationPanel=$("#team-invitation-panel"), invitationList=$("#team-invitation-list");
    list.replaceChildren(); invitationList.replaceChildren(); showMessage(status,"Chargement de l'équipe…");
    try {
      const owner=state.tenant.role==="owner";
      invitationPanel.hidden=!owner;
      const base="/api/v1/tenants/"+encodeURIComponent(state.tenant.id);
      const result=await api(base+"/members");
      const invitations=owner?(await api(base+"/invitations")).invitations||[]:[];
      const members=result.members||[];
      if (owner) {
        if (!invitations.length) {
          const empty=document.createElement("p"); empty.className="empty-state"; empty.textContent="Aucune invitation créée."; invitationList.appendChild(empty);
        }
        for (const invite of invitations) {
          const item=document.createElement("article"); item.className="invitation-item";
          const identity=document.createElement("div"); identity.className="team-member-identity";
          const email=document.createElement("strong"); email.textContent=invite.email;
          const meta=document.createElement("small"); meta.textContent=(invite.role==="admin"?"Administrateur":"Membre")+" · expire le "+new Date(invite.expires_at).toLocaleDateString("fr-FR");
          const statusLabel=document.createElement("span"); statusLabel.className="invitation-status"; statusLabel.textContent=({pending:"En attente",accepted:"Acceptée",revoked:"Révoquée",expired:"Expirée"})[invite.status]||invite.status;
          identity.append(email,meta,statusLabel); item.appendChild(identity);
          if (invite.status==="pending") {
            const revoke=document.createElement("button"); revoke.type="button"; revoke.className="button button-quiet"; revoke.textContent="Révoquer";
            revoke.addEventListener("click",async()=>{
              revoke.disabled=true;
              try {
                await api(base+"/invitations/"+encodeURIComponent(invite.id),{method:"DELETE"});
                await loadTeam();
                showMessage(status,"Invitation révoquée.",true);
              } catch(error) { showMessage(status,error.message); revoke.disabled=false; }
            });
            item.appendChild(revoke);
          }
          invitationList.appendChild(item);
        }
      }
      if (!members.length) {
        const empty=document.createElement("p"); empty.className="empty-state"; empty.textContent="Aucun membre enregistré."; list.appendChild(empty);
      }
      for (const member of members) {
        const card=document.createElement("article"); card.className="panel-card team-member";
        const identity=document.createElement("div"); identity.className="team-member-identity";
        const name=document.createElement("strong"); name.textContent=member.name||"Utilisateur";
        const email=document.createElement("span"); email.textContent=member.email||member.user_id;
        const meta=document.createElement("small"); meta.textContent="Membre depuis "+(member.created_at||"—");
        identity.append(name,email,meta);
        const controls=document.createElement("div"); controls.className="team-member-controls";
        const roleSelect=document.createElement("select"); roleSelect.setAttribute("aria-label","Rôle de "+(member.name||member.email||"membre"));
        for (const [value,label] of [["member","Membre"],["admin","Administrateur"]]) {
          const option=document.createElement("option"); option.value=value; option.textContent=label; roleSelect.appendChild(option);
        }
        roleSelect.value=member.role;
        const statusSelect=document.createElement("select"); statusSelect.setAttribute("aria-label","Accès de "+(member.name||member.email||"membre"));
        for (const [value,label] of [["active","Actif"],["suspended","Suspendu"]]) {
          const option=document.createElement("option"); option.value=value; option.textContent=label; statusSelect.appendChild(option);
        }
        statusSelect.value=member.status;
        const save=document.createElement("button"); save.type="button"; save.className="button button-quiet"; save.textContent="Enregistrer";
        const protectedOwner=member.role==="owner";
        roleSelect.disabled=!owner||protectedOwner; statusSelect.disabled=!owner||protectedOwner; save.hidden=!owner||protectedOwner;
        save.addEventListener("click",async()=>{
          save.disabled=true; showMessage(status,"Mise à jour des droits…");
          try {
            await api(base+"/members",{method:"PATCH",body:{user_id:member.user_id,role:roleSelect.value,status:statusSelect.value}});
            await loadTeam();
            showMessage(status,"Les autorisations de "+(member.name||member.email||"ce membre")+" ont été mises à jour.",true);
          } catch(error) { showMessage(status,error.message); save.disabled=false; }
        });
        if (protectedOwner) {
          const badge=document.createElement("span"); badge.className="secure-pill"; badge.textContent="Propriétaire"; controls.appendChild(badge);
        } else {
          controls.append(roleSelect,statusSelect,save);
        }
        card.append(identity,controls); list.appendChild(card);
      }
      const message=invitationNotice||(owner?"Seul le propriétaire peut modifier les rôles et suspendre un accès. Les liens d'invitation sont à transmettre manuellement ; aucun email n'est envoyé automatiquement.":"Consultation seule : la gestion des accès est réservée au propriétaire.");
      showMessage(status,message,true);
      invitationNotice="";
    } catch(error) { showMessage(status,error.message); }
  }

  $("#team-invitation-form").addEventListener("submit",async event=>{
    event.preventDefault();
    const form=event.currentTarget,button=$("#team-invitation-submit");
    button.disabled=true; showMessage($("#team-invitation-form-message"),"Création du lien sécurisé…");
    try {
      const result=await api("/api/v1/tenants/"+encodeURIComponent(state.tenant.id)+"/invitations",{method:"POST",body:{email:form.elements.email.value.trim(),role:form.elements.role.value}});
      const link=new URL(location.pathname,location.origin);
      link.hash = new URLSearchParams({tenant:state.tenant.id,invitation:result.token}).toString();
      $("#team-invitation-link").value=link.href;
      $("#team-invitation-result").hidden=false;
      form.reset();
      await loadTeam();
      showMessage($("#team-invitation-form-message"),"Lien créé. Il ne sera plus affiché après avoir quitté cette page : copiez-le maintenant.",true);
    } catch(error) { showMessage($("#team-invitation-form-message"),error.message); }
    finally { button.disabled=false; }
  });
  $("#team-invitation-copy").addEventListener("click",async()=>{
    const link=$("#team-invitation-link").value;
    try {
      await navigator.clipboard.writeText(link);
      showMessage($("#team-invitation-form-message"),"Lien copié.",true);
    } catch {
      $("#team-invitation-link").focus(); $("#team-invitation-link").select();
      showMessage($("#team-invitation-form-message"),"Sélectionnez le lien puis copiez-le manuellement.");
    }
  });

  async function loadCompanySettings() {
    const form=$("#company-settings-form"), status=$("#company-settings-message");
    showMessage(status,"Chargement des informations…");
    try {
      const result=await api("/api/v1/tenants/"+encodeURIComponent(state.tenant.id)+"/company-settings");
      const settings=result.settings||{};
      for (const field of form.elements) {
        if (!field.name) continue;
        if (field.type==="checkbox") field.checked=Number(settings[field.name])===1;
        else field.value=settings[field.name]==null?"":String(settings[field.name]);
      }
      const editable=["owner","admin"].includes(state.tenant.role);
      for (const field of form.elements) field.disabled=!editable;
      $("#company-settings-save").hidden=!editable;
      showMessage(status,editable?"Informations de l'entreprise chargées.":"Consultation seule : seuls le propriétaire et les administrateurs peuvent modifier ces informations.",true);
    } catch(error) { showMessage(status,error.message); }
  }
  $("#company-settings-form").addEventListener("submit",async event=>{
    event.preventDefault();
    const form=event.currentTarget,button=$("#company-settings-save"),body={};
    button.disabled=true; showMessage($("#company-settings-message"),"Enregistrement…");
    for (const field of form.elements) {
      if (!field.name||field.disabled) continue;
      if (field.type==="checkbox") body[field.name]=field.checked;
      else if (field.type==="number") body[field.name]=field.value===""?null:Number(field.value);
      else body[field.name]=field.value.trim()||null;
    }
    try {
      await api("/api/v1/tenants/"+encodeURIComponent(state.tenant.id)+"/company-settings",{method:"PATCH",body});
      showMessage($("#company-settings-message"),"Profil de l'entreprise enregistré.",true);
    } catch(error) { showMessage($("#company-settings-message"),error.message); }
    finally { button.disabled=false; }
  });

  async function loadOverview() {
    showMessage($("#workspace-message"), "");
    const requests = ["clients", "prospects", "jobs", "inbound-requests"].map(async resource => {
      try { return await loadData(resource); }
      catch { return []; }
    });
    const [clients, prospects, jobs, inbound] = await Promise.all(requests);
    $("#stat-clients").textContent = clients.length;
    $("#stat-prospects").textContent = prospects.length;
    $("#stat-jobs").textContent = jobs.length;
    $("#stat-inbound").textContent = inbound.length;
    const recent = $("#recent-requests");
    recent.replaceChildren();
    if (!inbound.length) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "Aucune demande reçue pour le moment.";
      recent.appendChild(empty);
      return;
    }
    inbound.slice(0, 4).forEach(item => recent.appendChild(createRecordCard(item, resources["inbound-requests"], true)));
  }

  async function loadData(resource) {
    const config = resources[resource];
    if (!config || !state.tenant) return [];
    const result = await api("/api/v1/tenants/" + encodeURIComponent(state.tenant.id) + "/" + resource);
    const data = result[config.key] || [];
    state.cache[resource] = data;
    return data;
  }

  async function loadResource(resource) {
    const config = resources[resource];
    if (!config) return;
    showMessage($("#workspace-message"), "Chargement…");
    $("#record-list").replaceChildren();
    try {
      const items = await loadData(resource);
      showMessage($("#workspace-message"), "");
      $("#resource-count").textContent = items.length + (items.length > 1 ? " éléments" : " élément");
      if (!items.length) {
        const empty = document.createElement("p");
        empty.className = "empty-state";
        empty.textContent = "Aucun élément pour le moment.";
        $("#record-list").appendChild(empty);
      } else {
        items.forEach(item => $("#record-list").appendChild(createRecordCard(item, config, false)));
      }
    } catch (error) {
      showMessage($("#workspace-message"), error.message);
      $("#resource-count").textContent = "";
    }
  }

  function createRecordCard(item, config, compact) {
    const card = document.createElement("article");
    card.className = compact ? "record-card recent-card" : "record-card";
    const heading = document.createElement("h3");
    heading.textContent = config.heading(item) || "Élément sans titre";
    card.appendChild(heading);
    const detail = config.detail(item);
    if (detail) {
      const paragraph = document.createElement("p");
      paragraph.textContent = detail;
      card.appendChild(paragraph);
    }
    const tags = config.tags(item) || [];
    if (tags.length) {
      const meta = document.createElement("div");
      meta.className = "record-meta";
      tags.forEach(tag => {
        const chip = document.createElement("span");
        chip.className = "meta-chip";
        chip.textContent = String(tag);
        meta.appendChild(chip);
      });
      card.appendChild(meta);
    }
    if (state.view === "documents" && !compact && item.storage_status === "stored") {
      const actions = document.createElement("div");
      actions.className = "record-actions";
      const download = document.createElement("button");
      download.className = "button button-quiet";
      download.type = "button";
      download.textContent = "Télécharger";
      download.addEventListener("click", () => downloadDocument(item));
      actions.appendChild(download);
      card.appendChild(actions);
    }
    if (state.view === "widget-installations" && !compact) {
      const actions = document.createElement("div");
      actions.className = "record-actions";
      const toggle = document.createElement("button");
      toggle.className = "button button-quiet";
      toggle.type = "button";
      toggle.textContent = item.status === "active" ? "Désactiver" : "Activer";
      toggle.addEventListener("click", () => updateWidget(item, item.status === "active" ? "disabled" : "active"));
      const copy = document.createElement("button");
      copy.className = "button button-quiet";
      copy.type = "button";
      copy.textContent = "Copier le code local";
      copy.addEventListener("click", () => copyWidgetCode(item));
      actions.append(toggle, copy);
      card.appendChild(actions);
    }
    return card;
  }

  async function copyWidgetCode(widget) {
    const snippet = '<script src="' + new URL("../widget/v1.js", location.href).href + '" data-widget-id="' +
      widget.public_id + '" data-api-base="' + API_BASE + '" defer></script>';
    try {
      await navigator.clipboard.writeText(snippet);
      showMessage($("#workspace-message"), "Code local copié. Il fonctionne uniquement avec le serveur de développement.", true);
    } catch {
      showMessage($("#workspace-message"), "Impossible de copier automatiquement. Sélectionnez le code dans les détails du widget.");
    }
  }

  async function updateWidget(widget, status) {
    try {
      await api("/api/v1/tenants/" + encodeURIComponent(state.tenant.id) + "/widget-installations/" + encodeURIComponent(widget.id), {
        method: "PATCH", body: { status }
      });
      await loadResource("widget-installations");
      showMessage($("#workspace-message"), status === "active" ? "Widget activé pour les domaines autorisés." : "Widget désactivé.");
    } catch (error) {
      showMessage($("#workspace-message"), error.message);
    }
  }

  async function openCreateDialog(resource) {
    const config = resources[resource];
    if (!config || !config.fields) return;
    for (const field of config.fields.filter(item => item.type === "relation")) {
      if (!state.cache[field.resource]) await loadData(field.resource);
    }
    $("#dialog-title").textContent = "Ajouter : " + config.title.toLowerCase();
    $("#dialog-message").textContent = "";
    const container = $("#dialog-fields");
    container.replaceChildren();
    config.fields.forEach(field => {
      const label = document.createElement("label");
      label.textContent = field.label + (field.required ? " *" : "");
      let control;
      if (field.type === "textarea") {
        control = document.createElement("textarea");
        control.rows = 3;
      } else if (field.type === "select" || field.type === "relation") {
        control = document.createElement("select");
        if (field.type === "relation") {
          const empty = document.createElement("option");
          empty.value = "";
          empty.textContent = "— Aucun —";
          control.appendChild(empty);
          (state.cache[field.resource] || []).forEach(item => {
            const option = document.createElement("option");
            option.value = item.id;
            option.textContent = item.name || item.title || item.invoice_number || item.label || item.id;
            control.appendChild(option);
          });
        } else {
          (field.options || []).forEach(value => {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = value;
            control.appendChild(option);
          });
        }
      } else {
        control = document.createElement("input");
        control.type = field.type || "text";
        if (field.type === "checkbox") control.checked = Boolean(field.value);
      }
      control.name = field.name;
      control.required = Boolean(field.required);
      if (field.maxLength) control.maxLength = field.maxLength;
      if (field.placeholder) control.placeholder = field.placeholder;
      if (field.min !== undefined) control.min = field.min;
      if (field.step !== undefined) control.step = field.step;
      if (field.value && field.type !== "checkbox") control.value = field.value;
      label.appendChild(control);
      container.appendChild(label);
    });
    $("#record-dialog").dataset.resource = resource;
    $("#record-dialog").showModal();
  }

  async function saveRecord() {
    const resource = $("#record-dialog").dataset.resource;
    const config = resources[resource];
    const form = $("#record-form");
    if (!form.reportValidity()) return;
    const body = {};
    for (const field of config.fields) {
      const control = form.elements.namedItem(field.name);
      if (field.type === "checkbox") {
        body[field.name] = control.checked;
        continue;
      }
      const value = String(control.value || "").trim();
      if (field.name === "allowed_origins") {
        body.allowed_origins = value.split(/[\n,;]+/).map(origin => origin.trim()).filter(Boolean);
      } else if (field.name === "amount_eur" && value) {
        const euros = Number(value.replace(",", "."));
        const cents = Math.round(euros * 100);
        if (!Number.isFinite(euros) || euros < 0 || !Number.isSafeInteger(cents)) {
          showMessage($("#dialog-message"), "Saisissez un montant valide.");
          return;
        }
        body.amount_cents = cents;
      } else if (value) {
        body[field.name] = value;
      }
    }
    if ((resource === "communications" || resource === "inbound-requests") && body.client_id && body.prospect_id) {
      showMessage($("#dialog-message"), "Associez cet élément à un client ou à un prospect, pas aux deux.");
      return;
    }
    if (resource === "prospects") body.origin = "app_v7";
    try {
      $("#save-record-button").disabled = true;
      const path = "/api/v1/tenants/" + encodeURIComponent(state.tenant.id) + "/" + resource;
      await api(path, { method: "POST", body });
      $("#record-dialog").close();
      await loadResource(resource);
      showMessage($("#workspace-message"), "Élément enregistré.", true);
    } catch (error) {
      showMessage($("#dialog-message"), error.message);
    } finally {
      $("#save-record-button").disabled = false;
    }
  }

  const localSignupToggle = $("#local-signup-toggle");
  const localSignupForm = $("#local-signup-form");
  if (["localhost", "127.0.0.1"].includes(location.hostname)) localSignupToggle.hidden = false;
  localSignupToggle.addEventListener("click", () => {
    localSignupForm.hidden = !localSignupForm.hidden;
    if (!localSignupForm.hidden) localSignupForm.elements.name.focus();
  });
  localSignupForm.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const password = form.elements.password.value;
    if (password !== form.elements.password_confirm.value) {
      showMessage($("#local-signup-message"), "Les deux mots de passe ne correspondent pas.");
      return;
    }
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    showMessage($("#local-signup-message"), "");
    try {
      await api("/api/auth/sign-up/email", {
        method: "POST",
        body: {
          name: form.elements.name.value.trim(),
          email: form.elements.email.value.trim(),
          password
        }
      });
      form.reset();
      showMessage($("#local-signup-message"), "Compte créé. Copiez le lien AUTH_TEST_VERIFICATION affiché dans le terminal du Worker local, ouvrez-le, puis revenez vous connecter.", true);
    } catch (error) {
      showMessage($("#local-signup-message"), error.message);
    } finally {
      button.disabled = false;
    }
  });

  $("#login-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    showMessage($("#login-message"), "");
    button.disabled = true;
    button.textContent = "Connexion…";
    try {
      await api("/api/auth/sign-in/email", {
        method: "POST",
        body: { email: form.elements.email.value.trim(), password: form.elements.password.value }
      });
      form.reset();
      await loadSession();
    } catch (error) {
      showMessage($("#login-message"), error.message);
    } finally {
      button.disabled = false;
      button.textContent = "Accéder à mon espace";
    }
  });

  $("#company-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    showMessage($("#company-message"), "");
    try {
      await api("/api/v1/tenants", { method: "POST", body: { name: form.elements.name.value.trim() } });
      await loadSession();
    } catch (error) {
      showMessage($("#company-message"), error.message);
    } finally {
      button.disabled = false;
    }
  });

  $("#logout-button").addEventListener("click", async () => {
    try { await api("/api/auth/sign-out", { method: "POST", body: {} }); } catch {}
    state.user = null;
    state.tenants = [];
    state.tenant = null;
    state.cache = {};
    showLogin("Vous êtes déconnecté.");
  });

  $("#main-navigation").addEventListener("click", event => {
    const button = event.target.closest("[data-view]");
    if (button) setView(button.dataset.view);
  });
  document.querySelectorAll("[data-open-view]").forEach(button => button.addEventListener("click", () => setView(button.dataset.openView)));
  $("#tenant-switcher").addEventListener("change", event => setTenant(event.target.value));
  $("#refresh-button").addEventListener("click", () => setView(state.view));
  $("#migration-scan-local").addEventListener("click", () => runMigrationScan());
  $("#migration-transfer-button").addEventListener("click", () => runMigrationTransfer());
  $("#migration-file").addEventListener("change", event => {
    const files = Array.from(event.currentTarget.files || []);
    runMigrationScan(files);
    event.currentTarget.value = "";
  });
  $("#create-record-button").addEventListener("click", async () => { await openCreateDialog(state.view); });
  $("#save-record-button").addEventListener("click", saveRecord);
  $("#record-form").addEventListener("submit", event => event.preventDefault());
  document.querySelectorAll("#record-dialog [value=cancel]").forEach(button => button.addEventListener("click", () => $("#record-dialog").close()));

  loadSession().catch(error => showLogin(error.message.includes("session") ? "" : error.message));
})();
