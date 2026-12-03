/**
 * JS Neurominds V1 — public-site/assets/js/static.js
 * Small render helpers for static pages (contact card from config).
 */
import { analytics } from './analytics.js';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function renderContact(cfg) {
  const card = document.querySelector('#contact-card');
  if (!card) return;
  // One card: details + the three actions (shown once) + map. Replaces the old two stacked blocks.
  const map = cfg.maps_embed_url
    ? `<iframe class="contact-map" src="${esc(cfg.maps_embed_url)}" title="Map to ${esc(cfg.clinic_name)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>`
    : `<a class="contact-map contact-map--link" href="${esc(cfg.maps_url)}" target="_blank" rel="noopener" data-map-link aria-label="Open ${esc(cfg.clinic_name)} on Google Maps"><span>🗺<br><span class="contact-map__label">Open in Google Maps</span></span></a>`;
  card.innerHTML = `
    <div class="contact-grid">
      <div class="contact-info">
        <h3>${esc(cfg.clinic_name)}</h3>
        <p>📍 ${esc(cfg.address)}</p>
        ${cfg.opening_hours_text ? `<p><strong>Hours:</strong> ${esc(cfg.opening_hours_text)}</p>` : ''}
        <p><strong>Phone:</strong> <a href="${esc(cfg.call_link)}">${esc(cfg.display_phone)}</a></p>
        ${cfg.email_support ? `<!--email_off--><p><strong>Email:</strong> <a href="mailto:${esc(cfg.email_support)}">${esc(cfg.email_support)}</a></p><!--/email_off-->` : ''}
        <div class="contact-actions">
          <a class="btn btn--primary" href="${esc(cfg.call_link)}" id="contact-call-btn">📞 Call the clinic</a>
          <a class="btn btn--ghost" href="${esc(cfg.whatsapp_link)}" target="_blank" rel="noopener" id="contact-wa-btn">💬 WhatsApp us</a>
          <a class="btn btn--ghost" href="${esc(cfg.maps_url)}" target="_blank" rel="noopener" data-map-link>🗺 Get directions</a>
        </div>
      </div>
      ${map}
    </div>`;
  card.querySelectorAll('[data-map-link]').forEach((a) => a.addEventListener('click', () => analytics.mapClick('contact')));
  const call = document.querySelector('#contact-call-btn');
  const wa = document.querySelector('#contact-wa-btn');
  if (call) call.addEventListener('click', () => analytics.callClick('contact'));
  if (wa) wa.addEventListener('click', () => analytics.whatsappClick('contact'));
}
