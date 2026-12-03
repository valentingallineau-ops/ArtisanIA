(() => {
  "use strict";
  const script = document.currentScript;
  const widgetId = script && script.dataset.widgetId;
  if (!widgetId || !/^[a-f0-9]{64}$/i.test(widgetId)) {
    console.error("ArtisanIA : identifiant de widget manquant ou invalide.");
    return;
  }
  const configuredApi = script.dataset.apiBase || "https://api.artisania.fr";
  let apiBase;
  try {
    const parsed = new URL(configuredApi, window.location.href);
    const local = ["localhost", "127.0.0.1"].includes(parsed.hostname);
    if (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) throw new Error("invalid protocol");
    apiBase = parsed.origin;
  } catch {
    console.error("ArtisanIA : adresse API invalide.");
    return;
  }

  function mount() {
    if (!document.body || document.querySelector("[data-artisania-widget-root]")) return;
    const host = document.createElement("div");
    host.setAttribute("data-artisania-widget-root", widgetId);
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = \`
      <style>
        :host { all: initial; color-scheme: light; font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
        *, *::before, *::after { box-sizing: border-box; }
        .launcher { position: fixed; z-index: 2147483000; right: 22px; bottom: 22px; border: 0; border-radius: 999px; padding: 14px 20px; color: #fff; background: linear-gradient(120deg,#101d3b,#234d83); box-shadow: 0 8px 28px #07152d44; font: inherit; font-size: 15px; font-weight: 650; line-height: 1.2; cursor: pointer; display: flex; align-items: center; gap: 10px; }
        .launcher:hover { filter: brightness(1.08); transform: translateY(-1px); }
        .launcher:focus-visible, .close:focus-visible, input:focus-visible, textarea:focus-visible, button:focus-visible { outline: 3px solid #f59e0b; outline-offset: 3px; }
        .dot { width: 9px; height: 9px; border-radius: 50%; background: #f59e0b; box-shadow: 0 0 0 4px #f59e0b33; }
        .panel { position: fixed; z-index: 2147483000; right: 22px; bottom: 86px; width: min(390px, calc(100vw - 28px)); max-height: min(690px, calc(100vh - 120px)); overflow: auto; border: 1px solid #dce3ed; border-radius: 20px; background: #fff; color: #17233c; box-shadow: 0 18px 60px #07152d38; }
        .panel[hidden] { display: none; }
        .header { position: sticky; top: 0; z-index: 1; padding: 20px 20px 16px; color: #fff; background: linear-gradient(125deg,#101d3b,#234d83); border-radius: 19px 19px 0 0; }
        .eyebrow { margin: 0 0 5px; color: #f8b44b; font-size: 11px; font-weight: 750; letter-spacing: .12em; text-transform: uppercase; }
        .heading { margin: 0; font-size: 20px; line-height: 1.25; font-weight: 750; }
        .intro { margin: 7px 30px 0 0; color: #e4eaf3; font-size: 13px; line-height: 1.45; }
        .close { position: absolute; top: 14px; right: 14px; width: 32px; height: 32px; border: 1px solid #ffffff44; border-radius: 50%; color: #fff; background: #ffffff14; font-size: 20px; cursor: pointer; }
        form { display: grid; gap: 12px; padding: 18px 20px 20px; }
        .field { display: grid; gap: 5px; }
        label { color: #25334b; font-size: 12px; font-weight: 700; }
        input, textarea { width: 100%; min-width: 0; border: 1px solid #d6deea; border-radius: 9px; padding: 10px 11px; color: #17233c; background: #fff; font: inherit; font-size: 14px; line-height: 1.35; }
        textarea { min-height: 94px; resize: vertical; }
        input::placeholder, textarea::placeholder { color: #8995a8; }
        .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .hint { margin: 0; color: #64728a; font-size: 11px; line-height: 1.4; }
        .consent { display: flex; align-items: flex-start; gap: 8px; color: #526078; font-size: 11px; line-height: 1.45; }
        .consent input { width: 15px; height: 15px; margin: 1px 0 0; flex: 0 0 auto; accent-color: #234d83; }
        .submit { border: 0; border-radius: 10px; padding: 12px 16px; color: #fff; background: linear-gradient(110deg,#1b3d6c,#2865a2); font: inherit; font-size: 14px; font-weight: 700; cursor: pointer; }
        .submit:disabled { opacity: .6; cursor: wait; }
        .status { min-height: 18px; margin: 0; color: #526078; font-size: 12px; line-height: 1.4; }
        .status[data-state="success"] { color: #166534; }
        .status[data-state="error"] { color: #b42318; }
        .trap { position: absolute !important; left: -10000px !important; width: 1px !important; height: 1px !important; overflow: hidden !important; }
        .footer { margin: -5px 20px 16px; color: #8792a4; font-size: 10px; text-align: center; }
        @media (max-width: 480px) {
          .launcher { right: 14px; bottom: 14px; }
          .panel { right: 8px; bottom: 76px; width: calc(100vw - 16px); max-height: calc(100vh - 94px); }
          form { padding: 15px; }
          .header { padding: 17px 17px 14px; }
        }
        @media (prefers-reduced-motion: reduce) { .launcher { transition: none; } }
      </style>
      <button class="launcher" type="button" aria-expanded="false" aria-controls="artisania-contact-panel">
        <span class="dot" aria-hidden="true"></span><span>Une question ?</span>
      </button>
      <section class="panel" id="artisania-contact-panel" role="dialog" aria-modal="false" aria-labelledby="artisania-title" hidden>
        <div class="header">
          <p class="eyebrow">ArtisanIA · Contact</p>
          <h2 class="heading" id="artisania-title">Parlons de votre projet</h2>
          <p class="intro">Décrivez votre besoin. Votre artisan recevra votre demande et pourra vous recontacter.</p>
          <button class="close" type="button" aria-label="Fermer">×</button>
        </div>
        <form novalidate>
          <div class="field">
            <label for="artisania-name">Votre nom *</label>
            <input id="artisania-name" name="name" autocomplete="name" maxlength="160" placeholder="Nom et prénom" required>
          </div>
          <div class="row">
            <div class="field">
              <label for="artisania-email">Email</label>
              <input id="artisania-email" name="email" type="email" autocomplete="email" maxlength="254" placeholder="vous@exemple.fr">
            </div>
            <div class="field">
              <label for="artisania-phone">Téléphone</label>
              <input id="artisania-phone" name="phone" type="tel" autocomplete="tel" maxlength="40" placeholder="06 00 00 00 00">
            </div>
          </div>
          <p class="hint">Indiquez au moins un moyen de vous joindre : email ou téléphone.</p>
          <div class="field">
            <label for="artisania-city">Ville (facultatif)</label>
            <input id="artisania-city" name="city" autocomplete="address-level2" maxlength="120" placeholder="Votre ville">
          </div>
          <div class="field">
            <label for="artisania-subject">Objet de la demande</label>
            <input id="artisania-subject" name="subject" maxlength="160" placeholder="Ex. : rénovation, dépannage…">
          </div>
          <div class="field">
            <label for="artisania-message">Votre besoin *</label>
            <textarea id="artisania-message" name="message" maxlength="5000" placeholder="Expliquez-nous ce dont vous avez besoin…" required></textarea>
          </div>
          <div class="field trap" aria-hidden="true">
            <label for="artisania-website">Ne pas remplir</label>
            <input id="artisania-website" name="website" tabindex="-1" autocomplete="off">
          </div>
          <label class="consent">
            <input type="checkbox" name="privacy_accepted" required>
            <span>J'accepte que mes coordonnées et ma demande soient transmises à l'entreprise contactée afin qu'elle puisse me répondre.</span>
          </label>
          <button class="submit" type="submit">Envoyer ma demande</button>
          <p class="status" role="status" aria-live="polite"></p>
        </form>
        <p class="footer">Formulaire sécurisé · Aucun paiement demandé</p>
      </section>
    \`;

    const launcher = shadow.querySelector(".launcher");
    const panel = shadow.querySelector(".panel");
    const close = shadow.querySelector(".close");
    const form = shadow.querySelector("form");
    const submit = shadow.querySelector(".submit");
    const status = shadow.querySelector(".status");
    const field = name => form.elements.namedItem(name);

    function setOpen(open) {
      panel.hidden = !open;
      launcher.setAttribute("aria-expanded", String(open));
      if (open) field("name").focus();
      else launcher.focus();
    }

    launcher.addEventListener("click", () => setOpen(panel.hidden));
    close.addEventListener("click", () => setOpen(false));
    panel.addEventListener("keydown", event => {
      if (event.key === "Escape") setOpen(false);
    });

    form.addEventListener("submit", async event => {
      event.preventDefault();
      status.textContent = "";
      status.removeAttribute("data-state");
      const email = field("email").value.trim();
      const phone = field("phone").value.trim();
      if (!email && !phone) {
        status.textContent = "Ajoutez votre email ou votre numéro de téléphone.";
        status.dataset.state = "error";
        field("email").focus();
        return;
      }
      if (!field("name").value.trim() || !field("message").value.trim() || !field("privacy_accepted").checked) {
        status.textContent = "Complétez les champs obligatoires avant l'envoi.";
        status.dataset.state = "error";
        return;
      }

      const payload = {
        name: field("name").value.trim(),
        email,
        phone,
        city: field("city").value.trim(),
        subject: field("subject").value.trim(),
        message: field("message").value.trim(),
        privacy_accepted: field("privacy_accepted").checked,
        website: field("website").value
      };
      submit.disabled = true;
      submit.textContent = "Envoi en cours…";
      try {
        const response = await fetch(apiBase + "/api/public/widget/" + encodeURIComponent(widgetId) + "/requests", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "omit",
          body: JSON.stringify(payload)
        });
        if (response.status === 202) {
          form.reset();
          status.textContent = "Merci, votre demande a bien été transmise. L'artisan pourra vous recontacter.";
          status.dataset.state = "success";
        } else if (response.status === 429) {
          status.textContent = "Trop de tentatives en peu de temps. Merci de réessayer un peu plus tard.";
          status.dataset.state = "error";
        } else if (response.status === 403 || response.status === 404) {
          status.textContent = "Ce formulaire n'est pas disponible depuis ce site. Contactez directement l'entreprise.";
          status.dataset.state = "error";
        } else {
          status.textContent = "L'envoi n'a pas abouti. Vérifiez votre connexion puis réessayez.";
          status.dataset.state = "error";
        }
      } catch {
        status.textContent = "Connexion impossible pour le moment. Merci de réessayer plus tard.";
        status.dataset.state = "error";
      } finally {
        submit.disabled = false;
        submit.textContent = "Envoyer ma demande";
      }
    });
  }

  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount, { once: true });
})();
