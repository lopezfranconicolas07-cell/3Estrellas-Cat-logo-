/* 3Estrellas - carrito y pedidos por WhatsApp
   Se agrega sin reemplazar el catálogo ni la conexión actual con Supabase.
*/
(() => {
  "use strict";

  const STORAGE_KEY = "3e_cart_v1";
  const CART_TTL_MS = 48 * 60 * 60 * 1000;
  const CLUB_CONTACT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  let cartUpdatedAt = Date.now();
  let cartExpiryTimer = null;
  let cart = loadCart();
  let whatsappNumber = window.THREEE_WHATSAPP || "";
  let activePromotions = [];
  let appliedCoupon = "";

  const RECOVERY_ENDPOINT = "https://pwiakszymoicfqxvkchm.supabase.co/functions/v1/threee-recovery-track";
  const RECOVERY_API_KEY = "sb_publishable_i0xPBsdCEkHpyNSrPlpTDw_Ku6wrXU5";
  const RECOVERY_SESSION_KEY = "3e_recovery_session_v1";
  const RECOVERY_STARTED_KEY = "3e_recovery_started_v1";
  const CLUB_CONTACT_KEY = "3e_club_contact_v1";
  const CLUB_LAST_SHOWN_KEY = "3e_club_last_shown_v1";
  const CLUB_INTERVAL_MS = 36 * 60 * 60 * 1000;
  let recoveryQueue = Promise.resolve();

  function makeUuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0;
      return (c === "x" ? r : (r & 3 | 8)).toString(16);
    });
  }

  function recoverySnapshot() {
    return {
      cart_items: cart.map(item => ({
        id: item.id,
        name: item.name,
        category: item.category,
        size: item.size,
        quantity: item.quantity,
        unit_price: item.transferPrice || 0
      })),
      cart_total: cart.reduce((sum, item) => sum + (item.transferPrice || 0) * item.quantity, 0)
    };
  }

  function trackRecovery(eventType, contact = {}) {
    if (!cart.length && contact.contact_opt_in !== true && contact.marketing_opt_in !== true) return Promise.resolve();
    let sessionId = localStorage.getItem(RECOVERY_SESSION_KEY);
    if (!sessionId) {
      sessionId = makeUuid();
      localStorage.setItem(RECOVERY_SESSION_KEY, sessionId);
      localStorage.removeItem(RECOVERY_STARTED_KEY);
    }
    const snapshot = recoverySnapshot();
    const consentProvided = Object.prototype.hasOwnProperty.call(contact, "contact_opt_in");
    const consent = contact.contact_opt_in === true;
    const marketingConsentProvided = Object.prototype.hasOwnProperty.call(contact, "marketing_opt_in");
    const marketingConsent = contact.marketing_opt_in === true;
    const payload = {
      session_id: sessionId,
      event_type: eventType,
      ...snapshot,
      ...(consentProvided || marketingConsentProvided ? {
        contact_opt_in: consentProvided ? consent : false,
        marketing_opt_in: marketingConsent,
        customer_name: contact.customer_name || "",
        customer_phone: contact.customer_phone || ""
      } : {})
    };
    recoveryQueue = recoveryQueue.then(async () => {
      const send = async (body) => {
        try {
          const response = await fetch(RECOVERY_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json", "apikey": RECOVERY_API_KEY },
            body: JSON.stringify(body),
            keepalive: true
          });
          if (!response.ok) throw new Error("HTTP " + response.status);
          return true;
        } catch (error) {
          console.warn("No se pudo registrar el seguimiento del carrito.", error);
          return false;
        }
      };
      let saved = true;
      if (localStorage.getItem(RECOVERY_STARTED_KEY) !== sessionId) {
        saved = await send({ ...payload, event_type: "session_started", contact_opt_in: false }) && saved;
        localStorage.setItem(RECOVERY_STARTED_KEY, sessionId);
      }
      saved = await send(payload) && saved;
      return saved;
    });
    return recoveryQueue;
  }

  function loadCart() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (Array.isArray(saved)) {
        cartUpdatedAt = Date.now();
        if (saved.length) localStorage.setItem(STORAGE_KEY, JSON.stringify({items:saved,updatedAt:cartUpdatedAt}));
        return saved;
      }
      if (!saved || !Array.isArray(saved.items)) return [];
      cartUpdatedAt = Number(saved.updatedAt || Date.now());
      if (Date.now() - cartUpdatedAt >= CART_TTL_MS) {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(RECOVERY_SESSION_KEY);
        localStorage.removeItem(RECOVERY_STARTED_KEY);
        return [];
      }
      return saved.items;
    } catch (_) {
      return [];
    }
  }

  function getClubContact() {
    try {
      const saved = JSON.parse(localStorage.getItem(CLUB_CONTACT_KEY) || "null");
      if (!saved || !saved.phone || Date.now() - Number(saved.savedAt || 0) >= CLUB_CONTACT_TTL_MS) {
        localStorage.removeItem(CLUB_CONTACT_KEY);
        return null;
      }
      return saved;
    } catch (_) {
      localStorage.removeItem(CLUB_CONTACT_KEY);
      return null;
    }
  }

  function fillCheckoutContact() {
    const saved=getClubContact();if(!saved)return;
    ["#threee-contact-form","#threee-checkout"].forEach(selector=>{
      const form=document.querySelector(selector);if(!form)return;
      if(form.elements.customerPhone&&!form.elements.customerPhone.value)form.elements.customerPhone.value=saved.phone;
      if(form.elements.customerName&&!form.elements.customerName.value&&saved.name)form.elements.customerName.value=saved.name;
    });
  }

  function scheduleCartExpiry() {
    clearTimeout(cartExpiryTimer);
    if (!cart.length) return;
    const remaining = Math.max(0, CART_TTL_MS - (Date.now() - cartUpdatedAt));
    cartExpiryTimer = setTimeout(() => {
      if (Date.now() - cartUpdatedAt >= CART_TTL_MS) {
        cart = [];
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(RECOVERY_SESSION_KEY);
        localStorage.removeItem(RECOVERY_STARTED_KEY);
        updateCartBadge();
        renderCart();
      } else scheduleCartExpiry();
    }, remaining);
  }

  function saveCart() {
    cartUpdatedAt = Date.now();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({items:cart,updatedAt:cartUpdatedAt}));
    scheduleCartExpiry();
    updateCartBadge();
    if (cart.length) trackRecovery("cart_updated");
  }

  function cleanText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function moneyNumber(value) {
    // Formatos argentinos habituales: "$29.990" o "$29,990".
    const digits = String(value || "").replace(/[^\d]/g, "");
    return digits ? Number(digits) : 0;
  }

  function formatMoney(value) {
    return new Intl.NumberFormat("es-AR", {
      style: "currency", currency: "ARS", maximumFractionDigits: 0
    }).format(value || 0);
  }

  function installmentInfo(item) {
    const text = String(item.installmentText || "");
    const countMatch = text.match(/(\d+)\s*cuotas?/i);
    const count = countMatch ? Number(countMatch[1]) : 3;
    // Tomar únicamente el importe posterior a "de", sin sumar el número de cuotas.
    const priceMatch = text.match(/cuotas?\s*de\s*\$?\s*([\d.,]+)/i);
    const perInstallment = priceMatch ? moneyNumber(priceMatch[1]) : 0;
    return { count, perInstallment, cardTotal: perInstallment * count };
  }

  function getProductFromCard(card) {
    const name = cleanText(card.querySelector(".name")?.textContent);
    const category = cleanText(card.querySelector(".cat")?.textContent);
    const installmentText = cleanText(card.querySelector(".price:not(.transfer)")?.textContent);
    const transferText = cleanText(card.querySelector(".transfer")?.textContent)
      .replace(/por transferencia/i, "").trim();
    const size = cleanText(card.dataset.selectedSize || card.querySelector(".size")?.textContent).replace(/^talles?:\s*/i, "");
    const image = card.querySelector(".photo img")?.getAttribute("src") || "";
    let sizeStock={};try{sizeStock=JSON.parse(card.dataset.sizeStock||"{}");}catch(_){sizeStock={};}
    const maxStock=Math.max(0,Number(sizeStock[size])||0);
    return {
      id: String(card.dataset.productId || [name, size, transferText].join("|").toLowerCase()),
      name, category, installmentText, transferText, size, image, sizeStock, maxStock,
      transferPrice: moneyNumber(transferText)
    };
  }

  function addButtonToCard(card) {
    if (!card || card.dataset.cartReady === "1") return;
    const product = getProductFromCard(card);
    if (!product.name || !Object.values(product.sizeStock).some(quantity => Number(quantity) > 0)) return;

    const button = document.createElement("button");
    button.type = "button";
    button.className = "buy threee-add";
    button.textContent = "Elegir talle";
    button.setAttribute("data-product-id", product.id);
    const stockLabel = card.querySelector(".stock");
    if (stockLabel) stockLabel.insertAdjacentElement("afterend", button);
    else card.querySelector(".info")?.appendChild(button);
    card.dataset.cartReady = "1";
  }

  function scanProducts(root = document) {
    root.querySelectorAll(".product").forEach(addButtonToCard);
  }

  function totalItems() {
    return cart.reduce((sum, item) => sum + item.quantity, 0);
  }

  function updateCartBadge() {
    const badge = document.querySelector("#threee-cart-count");
    if (badge) badge.textContent = totalItems();
    const headerBadge=document.querySelector("#threee-header-cart-count");
    if(headerBadge)headerBadge.textContent=totalItems();
  }

  function addProduct(card) {
    const product = getProductFromCard(card);
    delete card.dataset.selectedSize;
    // El selector de talle se abre desde la ficha del producto; no mostrar alertas nativas si aún no hay talle elegido.
    if (!product.name || !product.size || product.maxStock < 1) return;
    const existing = cart.find(item => item.id === product.id && item.size === product.size);
    if (existing) {existing.maxStock=product.maxStock;if(existing.quantity>=product.maxStock){alert("No hay más unidades disponibles de ese talle.");return;}existing.quantity += 1;}
    else cart.push({ ...product, quantity: 1 });
    saveCart();
    renderCart();
  }

  function cartKey(item){return String(item.id)+"::"+String(item.size||"");}
  function changeQuantity(key, delta) {
    const item = cart.find(entry => cartKey(entry) === key);
    if (!item) return;
    if(delta>0 && Number(item.maxStock)>0 && item.quantity>=Number(item.maxStock)){alert("No hay más unidades disponibles de ese talle.");return;}
    item.quantity += delta;
    if (item.quantity <= 0) cart = cart.filter(entry => cartKey(entry) !== key);
    saveCart();
    renderCart();
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[ch]);
  }


  async function loadPromotions(){
    try{
      const response=await fetch("https://pwiakszymoicfqxvkchm.supabase.co/rest/v1/promotions?select=*&active=eq.true",{headers:{apikey:RECOVERY_API_KEY}});
      if(!response.ok) throw new Error("No se pudieron cargar las promociones");
      activePromotions=await response.json();
      const list=document.querySelector("#threee-promo-strip-items");
      if(list)list.innerHTML=activePromotions.map(p=>`<div>${escapeHtml(p.name)}${p.code?` · Código: <strong>${escapeHtml(p.code)}</strong>`:""}${p.description?` · ${escapeHtml(p.description)}`:""}</div>`).join("")||"Por ahora no hay promociones activas.";
    }catch(error){console.warn("Promociones no disponibles.",error);activePromotions=[];}
  }
  function promoEligible(promo,payment){
    const now=Date.now();
    if(!promo.active || (promo.starts_at&&new Date(promo.starts_at).getTime()>now) || (promo.ends_at&&new Date(promo.ends_at).getTime()<now))return false;
    if(!(promo.payment_methods||[]).includes(payment))return false;
    const eligible=cart.filter(item=>{
      const productMatch=!(promo.product_ids||[]).length||(promo.product_ids||[]).map(String).includes(String(item.id));
      const categoryMatch=!(promo.categories||[]).length||(promo.categories||[]).some(c=>String(c).toLowerCase()===String(item.category).toLowerCase());
      return productMatch&&categoryMatch;
    });
    const qty=eligible.reduce((n,item)=>n+item.quantity,0);
    const subtotal=eligible.reduce((n,item)=>n+unitPrice(item,payment)*item.quantity,0);
    return qty>=Number(promo.min_quantity||1)&&subtotal>=Number(promo.min_purchase||0)&&eligible.length>0;
  }
  function unitPrice(item,payment){
    if(payment==="card")return installmentInfo(item).cardTotal;
    return Number(item.transferPrice)||0;
  }
  function promotionDiscount(promo,payment){
    const eligible=cart.filter(item=>{
      const productMatch=!(promo.product_ids||[]).length||(promo.product_ids||[]).map(String).includes(String(item.id));
      const categoryMatch=!(promo.categories||[]).length||(promo.categories||[]).some(c=>String(c).toLowerCase()===String(item.category).toLowerCase());
      return productMatch&&categoryMatch;
    }).flatMap(item=>Array.from({length:item.quantity},()=>({price:unitPrice(item,payment)}))).sort((a,b)=>b.price-a.price);
    const qty=eligible.length, subtotal=eligible.reduce((n,x)=>n+x.price,0), group= Math.max(2,Number(promo.min_quantity)||2);
    if(!qty)return 0;
    if(promo.promotion_type==="percentage")return subtotal*Number(promo.value||0)/100;
    if(promo.promotion_type==="fixed_amount")return Math.min(subtotal,Number(promo.value||0));
    if(promo.promotion_type==="bundle_fixed"){
      const groups=Math.floor(qty/group);let discount=0;
      for(let g=0;g<groups;g++)discount+=Math.max(0,eligible.slice(g*group,(g+1)*group).reduce((n,x)=>n+x.price,0)-Number(promo.fixed_price||0));
      return discount;
    }
    if(promo.promotion_type==="bogo"){
      let discount=0;for(let i=1;i<qty;i+=2)discount+=eligible[i].price;return discount;
    }
    if(promo.promotion_type==="second_percentage"){
      let discount=0;for(let i=1;i<qty;i+=2)discount+=eligible[i].price*Number(promo.value||0)/100;return discount;
    }
    return 0;
  }
  function calculatePromotion(payment){
    const base=cart.reduce((n,item)=>n+unitPrice(item,payment)*item.quantity,0);
    const automatic=activePromotions.filter(p=>!p.code&&promoEligible(p,payment)).map(p=>({promo:p,discount:promotionDiscount(p,payment)})).sort((a,b)=>b.discount-a.discount);
    const couponCode=appliedCoupon.trim().toUpperCase();
    const coupon=couponCode?activePromotions.find(p=>p.code===couponCode&&promoEligible(p,payment)):null;
    const chosen=[];
    const automaticBest=automatic[0]&&automatic[0].discount>0?automatic[0]:null;
    const couponResult=coupon?{promo:coupon,discount:promotionDiscount(coupon,payment)}:null;
    if(automaticBest&&couponResult&&couponResult.discount>0){
      if(automaticBest.promo.stackable===true&&coupon.stackable===true)chosen.push(automaticBest,couponResult);
      else chosen.push(couponResult.discount>automaticBest.discount?couponResult:automaticBest);
    }else if(automaticBest)chosen.push(automaticBest);
    else if(couponResult&&couponResult.discount>0)chosen.push(couponResult);
    const discount=Math.min(base,chosen.reduce((n,x)=>n+x.discount,0));
    let couponMessage="";
    if(couponCode&&!coupon)couponMessage="El cupón no es válido para este pago o no cumple las condiciones.";
    else if(coupon&&chosen.some(x=>x.promo.id===coupon.id))couponMessage="Cupón aplicado: "+coupon.code;
    else if(coupon)couponMessage="La oferta automática elegida ofrece un mayor beneficio que este cupón.";
    return {base,discount,total:Math.max(0,base-discount),chosen,couponMessage};
  }

  function createInterface() {
    if (document.querySelector("#threee-cart-button")) return;

    const style = document.createElement("style");
    style.textContent = `
      #threee-cart-button{position:fixed;right:16px;bottom:18px;z-index:9998;background:#8b5cf6;color:#fff;border:0;border-radius:999px;padding:14px 18px;font-weight:800;box-shadow:0 8px 28px #0007;cursor:pointer}
      #threee-cart-count{display:inline-flex;min-width:22px;height:22px;align-items:center;justify-content:center;border-radius:50%;background:#fff;color:#24143b;margin-left:7px;font-size:12px}
      #threee-cart-overlay{position:fixed;inset:0;background:#fff;z-index:10030;display:none;align-items:stretch;justify-content:center;padding:0}
      #threee-cart-overlay.open{display:flex}
      #threee-cart-panel{background:#fff;color:#17131c;width:100%;height:100%;max-height:100dvh;overflow:auto;padding:clamp(16px,4vw,32px);font-family:'DM Sans',Arial,sans-serif}
      #threee-cart-panel h2{margin:0 0 5px;font-size:25px;color:#111}
      #threee-cart-panel .threee-muted{color:#77717f;font-size:13px}
      #threee-cart-panel .threee-line{display:flex;gap:12px;align-items:center;padding:14px 0;border-bottom:1px solid #e8e6ed}
      #threee-cart-panel .threee-line img{width:76px;height:88px;object-fit:cover;background:#f2f0f4}
      #threee-cart-panel .threee-details{flex:1;min-width:0;color:#17131c}
      #threee-cart-panel .threee-details strong{display:block;margin-bottom:4px}
      #threee-cart-panel .threee-price-card{font-size:13px;color:#333;margin-top:7px}
      #threee-cart-panel .threee-price-card strong{display:inline;color:#6d42d8}
      #threee-cart-panel .threee-price-transfer{font-size:13px;color:#555;margin-top:4px}
      #threee-cart-panel .threee-price-transfer strong{display:inline;color:#18834a}
      #threee-cart-panel .threee-qty{display:flex;align-items:center;gap:9px;margin-top:8px}
      #threee-cart-panel .threee-qty button{padding:5px 11px;border-radius:4px;background:#f4f1f8;color:#17131c;border:1px solid #ddd6e8}
      #threee-cart-panel .threee-field{display:block;margin-top:12px;font-size:13px;color:#333}
      #threee-cart-panel input,#threee-cart-panel select,#threee-cart-panel textarea{display:block;width:100%;margin-top:5px;padding:13px;border-radius:4px;border:1px solid #d8d4de;background:#fff;color:#17131c;font:inherit}
      #threee-cart-panel textarea{min-height:70px;resize:vertical}
      #threee-cart-panel .threee-actions{display:flex;gap:9px;margin-top:18px}
      #threee-cart-panel .threee-actions button{flex:1;padding:14px;border-radius:4px;border:0;font-weight:800;cursor:pointer;white-space:normal}
      #threee-cart-panel .threee-primary{background:#8b5cf6;color:white}
      #threee-cart-panel .threee-secondary{background:#fff;color:#17131c;border:1px solid #222!important}
      #threee-cart-panel .threee-total{display:flex;justify-content:space-between;gap:12px;padding:12px 0;font-weight:800;border-bottom:1px solid #eee}
      #threee-cart-panel .threee-empty{padding:28px 4px;text-align:center;color:#777}
      #threee-cart-panel .threee-step{max-width:980px;margin:0 auto}
      #threee-cart-panel .threee-summary-box{background:#f7f5fa;padding:16px;margin-top:18px}
      #threee-cart-panel .threee-success{text-align:center;max-width:520px;margin:12vh auto;padding:30px 18px}
      #threee-cart-panel .threee-order-number{font-size:24px;font-weight:900;color:#6d42d8;margin:16px 0}
      #threee-cart-panel [hidden]{display:none!important}
      @media(min-width:700px){#threee-cart-panel .threee-step{padding:20px 5vw}#threee-cart-panel .threee-cart-columns{display:grid;grid-template-columns:1.1fr .9fr;gap:34px}}
      @media(max-width:600px){#threee-cart-button{right:12px;bottom:calc(12px + env(safe-area-inset-bottom));min-height:48px;padding:12px 16px}#threee-cart-overlay{padding:0;align-items:stretch}#threee-cart-panel{width:100%;max-height:100dvh;border-radius:0;padding:18px 15px calc(20px + env(safe-area-inset-bottom));overflow-y:auto}#threee-cart-panel .threee-actions{position:sticky;bottom:0;background:#fff;padding:12px 0 max(8px,env(safe-area-inset-bottom))}#threee-cart-panel .threee-actions button{min-height:48px}}
    `;

    document.head.appendChild(style);

    const button = document.createElement("button");
    button.id = "threee-cart-button";
    button.type = "button";
    button.innerHTML = 'Mi carrito <span id="threee-cart-count">0</span>';
    button.addEventListener("click", openCart);
    document.body.appendChild(button);

    const overlay = document.createElement("div");
    overlay.id = "threee-cart-overlay";
    overlay.innerHTML = `
      <section id="threee-cart-panel" role="dialog" aria-modal="true" aria-labelledby="threee-cart-title">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:1px solid #eee;padding-bottom:15px;margin-bottom:20px"><div><div style="font-size:10px;letter-spacing:2px;color:#8b5cf6;font-weight:900">3ESTRELLAS</div><h2 id="threee-cart-title">Mi carrito</h2><div class="threee-muted" id="threee-cart-subtitle">Revisá tus prendas antes de continuar.</div></div><button type="button" id="threee-close" class="threee-secondary">× Cerrar</button></div>
        <div id="threee-cart-step-one" class="threee-step"><div class="threee-cart-columns"><div><h3>Tus prendas</h3><div id="threee-cart-items"></div></div><div><div class="threee-summary-box"><h3>Resumen de compra</h3><div id="threee-cart-summary"></div><p class="threee-muted">Importes sin envío. El costo se informa según el destino.</p></div><form id="threee-contact-form"><h3>Tus datos</h3><label class="threee-field">Nombre y apellido *<input name="customerName" required autocomplete="name"></label><label class="threee-field">Teléfono / WhatsApp *<input name="customerPhone" required type="tel" autocomplete="tel" placeholder="Ej. 261 123 4567"></label><label class="threee-muted"><input type="checkbox" name="recoveryConsent"> Acepto recibir un único mensaje si dejo el pedido pendiente.</label></form></div></div><div class="threee-actions"><button type="button" id="threee-continue" class="threee-secondary">Seguir comprando</button><button type="button" id="threee-go-checkout" class="threee-primary">Continuar con pago y envío</button></div></div>
        <div id="threee-cart-step-two" class="threee-step" hidden><form id="threee-checkout"><input type="hidden" name="customerName"><input type="hidden" name="customerPhone"><input type="checkbox" name="recoveryConsent" hidden><div class="threee-cart-columns"><div><h3>Pago y envío</h3><label class="threee-field">Método de pago *<select name="payment" required><option value="">Elegí cómo querés pagar</option><option value="card">Tarjeta / Mercado Pago · 3 cuotas sin interés</option><option value="transfer">Transferencia · 20% OFF</option><option value="cash">Efectivo · 20% OFF</option></select></label><div id="threee-payment-benefit" class="threee-muted">Elegí un medio para ver sus beneficios.</div><label class="threee-field">Cupón de descuento<div style="display:flex;gap:8px"><input id="threee-coupon-code" placeholder="Ingresá tu código"><button type="button" id="threee-apply-coupon" class="threee-secondary">Aplicar</button></div></label><label class="threee-field">Método de envío *<select name="delivery" required><option value="">Elegí una opción</option><option value="pickup">Retiro a coordinar</option><option value="shipping">Envío a domicilio</option><option value="meeting">Punto de encuentro</option></select></label><label class="threee-field">Localidad *<input name="city" placeholder="Ej. La Paz, Mendoza"></label><div id="threee-shipping-fields" hidden><label class="threee-field">Provincia *<input name="province"></label><label class="threee-field">Dirección y altura *<input name="address"></label><label class="threee-field">Código postal<input name="postalCode"></label></div><label class="threee-field">Observaciones<textarea name="notes"></textarea></label></div><div><div class="threee-summary-box"><h3>Tu pedido</h3><div id="threee-checkout-summary"></div><p class="threee-muted">El envío se coordina y confirma con 3Estrellas. No se cobra en esta pantalla.</p></div></div></div><div class="threee-actions"><button type="button" id="threee-back-cart" class="threee-secondary">Volver al carrito</button><button type="submit" id="threee-submit-order" class="threee-primary">Enviar pedido</button></div></form></div><div id="threee-order-success" hidden></div>
      </section>`;

    overlay.addEventListener("click", event => {
      if (event.target === overlay) closeCart();
    });
    document.body.appendChild(overlay);
    document.querySelector("#threee-close").addEventListener("click", closeCart);
    document.querySelector("#threee-continue").addEventListener("click", closeCart);
    document.querySelector("#threee-checkout").addEventListener("submit", submitOrder);
    document.querySelector("#threee-go-checkout").addEventListener("click",goToCheckout);
    document.querySelector("#threee-back-cart").addEventListener("click",()=>showCartStep(1));
    document.querySelector("#threee-checkout [name=\"payment\"]").addEventListener("change",renderCart);
    document.querySelector("#threee-checkout [name=\"delivery\"]").addEventListener("change",renderCart);
    document.querySelector("#threee-apply-coupon").addEventListener("click",()=>{appliedCoupon=document.querySelector("#threee-coupon-code").value.trim().toUpperCase();renderCart();});
    const recoveryForm=document.querySelector("#threee-contact-form");
    let recoverySaveTimer=null;
    let lastSavedRecoveryContact="";
    const saveRecoveryContact=()=>{
      clearTimeout(recoverySaveTimer);
      if(!cart.length)return;
      const customerName=cleanText(recoveryForm.elements.customerName.value);
      const customerPhone=cleanText(recoveryForm.elements.customerPhone.value);
      if(customerPhone.replace(/\D/g,"").length<8)return;
      const signature=customerName+"|"+customerPhone.replace(/\D/g,"");
      recoverySaveTimer=setTimeout(()=>{
        if(signature===lastSavedRecoveryContact)return;
        lastSavedRecoveryContact=signature;
        trackRecovery("checkout_started",{contact_opt_in:recoveryForm.elements.recoveryConsent.checked,customer_name:customerName,customer_phone:customerPhone});
      },450);
    };
    recoveryForm.elements.customerName.addEventListener("input",saveRecoveryContact);
    recoveryForm.elements.customerName.addEventListener("blur",saveRecoveryContact);
    recoveryForm.elements.customerPhone.addEventListener("input",saveRecoveryContact);
    recoveryForm.elements.customerPhone.addEventListener("blur",saveRecoveryContact);
    recoveryForm.elements.customerPhone.addEventListener("change",saveRecoveryContact);
    recoveryForm.elements.recoveryConsent.addEventListener("change",saveRecoveryContact);
    createClubInterface();
    updateCartBadge();
    fillCheckoutContact();
    renderCart();
  }

  function createClubInterface() {
    if (document.querySelector("#threee-club-overlay")) return;
    getClubContact(); // Conserva el WhatsApp durante siete días.
    const style = document.createElement("style");
    style.textContent = `
      #threee-club-overlay{position:fixed;inset:0;z-index:10020;display:none;align-items:center;justify-content:center;padding:18px;background:#050509df;backdrop-filter:blur(9px)}
      #threee-club-overlay.open{display:flex}
      #threee-club-card{position:relative;width:min(100%,380px);padding:22px 19px 17px;background:radial-gradient(ellipse at 85% 0%,#6240a833,transparent 45%),#111019;border:1px solid #4a3b65;border-radius:12px;box-shadow:0 24px 90px #000b;color:#fff;font-family:Arial,sans-serif}
      #threee-club-close{position:absolute;right:10px;top:9px;width:34px;height:34px;border-radius:50%;background:#24202d;border:1px solid #51445e;color:#fff;font-size:21px;padding:0}
      #threee-club-kicker{font-size:11px;letter-spacing:3px;color:#c4b5fd;font-weight:900}
      #threee-club-card h2{font-size:26px;line-height:1;margin:8px 0 7px;letter-spacing:-1px}
      #threee-club-card p{font-size:12px;line-height:1.4;color:#c9c4d2;margin:0 0 12px}
      #threee-club-card label{display:block;margin:9px 0 4px;font-size:11px;color:#e8e3f0;font-weight:700}
      #threee-club-card input[type=text],#threee-club-card input[type=tel]{width:100%;padding:11px;border-radius:6px;border:1px solid #51445e;background:#09080e;color:#fff;font:inherit;font-size:16px}
      #threee-club-card .club-consent{display:flex;gap:8px;align-items:flex-start;margin:9px 0;color:#c9c4d2;font-size:10px;line-height:1.35;font-weight:400}
      #threee-club-card .club-consent input{margin:2px 0 0;accent-color:#8b5cf6}
      #threee-club-submit{width:100%;padding:12px;border:0;border-radius:6px;background:#7547d8;color:#fff;font-weight:900;letter-spacing:.7px}
      #threee-club-skip{display:block;margin:12px auto 0;padding:7px;background:transparent;border:0;color:#aaa2b2;font-size:12px}
      #threee-club-note{font-size:10px!important;color:#91899e!important;text-align:center;margin:12px 0 0!important}
    `;
    document.head.appendChild(style);
    const overlay = document.createElement("div");
    overlay.id = "threee-club-overlay";
    overlay.innerHTML = `
      <section id="threee-club-card" role="dialog" aria-modal="true" aria-labelledby="threee-club-title">
        <button type="button" id="threee-club-close" aria-label="Cerrar">×</button>
        <div id="threee-club-kicker">3ESTRELLAS PRESENTA</div>
        <h2 id="threee-club-title">3E CLUB ☆</h2>
        <p>Nuevos ingresos y beneficios exclusivos de 3E, directo a tu WhatsApp.</p>
        <form id="threee-club-form">
          <label for="threee-club-name">Nombre (opcional)</label>
          <input id="threee-club-name" name="name" type="text" maxlength="100" autocomplete="name" placeholder="Tu nombre">
          <label for="threee-club-phone">Tu WhatsApp</label>
          <input id="threee-club-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="24" required placeholder="Ej. 261 123 4567">
          <label class="club-consent"><input type="checkbox" name="marketingConsent"><span>Quiero recibir novedades y ofertas de 3E.</span></label>
          <label class="club-consent"><input type="checkbox" name="recoveryConsent"><span>Acepto un único recordatorio si dejo un carrito pendiente.</span></label>
          <button id="threee-club-submit" type="submit">QUIERO SER PARTE ☆</button>
        </form>
        <button type="button" id="threee-club-skip">Ahora no, gracias</button>
        <p id="threee-club-note">Guardamos tu WhatsApp durante 7 días para facilitar tu compra.</p>
      </section>`;
    document.body.appendChild(overlay);
    const existingContact = getClubContact();
    if (existingContact) {
      overlay.querySelector("#threee-club-phone").value = existingContact.phone;
      if (existingContact.name) overlay.querySelector("#threee-club-name").value = existingContact.name;
    }
    const close = () => overlay.classList.remove("open");
    const dismiss = () => {
      localStorage.setItem(CLUB_LAST_SHOWN_KEY, String(Date.now()));
      close();
    };
    overlay.querySelector("#threee-club-close").addEventListener("click", dismiss);
    overlay.querySelector("#threee-club-skip").addEventListener("click", dismiss);
    overlay.addEventListener("click", event => { if (event.target === overlay) dismiss(); });
    overlay.querySelector("#threee-club-form").addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      if (!form.reportValidity()) return;
      const name = cleanText(form.elements.name.value);
      const phone = cleanText(form.elements.phone.value);
      if (phone.split("").filter(ch => ch >= "0" && ch <= "9").length < 8) {
        alert("Ingresá un número de WhatsApp válido.");
        return;
      }
      const submit = overlay.querySelector("#threee-club-submit");
      submit.disabled = true;
      submit.textContent = "GUARDANDO…";
      try {
        const saved = await trackRecovery("session_started", {contact_opt_in:form.elements.recoveryConsent.checked,marketing_opt_in:form.elements.marketingConsent.checked,customer_name:name,customer_phone:phone});
        if (saved === false) throw new Error("No se pudo guardar el contacto");
        localStorage.setItem(CLUB_CONTACT_KEY, JSON.stringify({name,phone,savedAt:Date.now()}));
        localStorage.setItem(CLUB_LAST_SHOWN_KEY, String(Date.now()));
        fillCheckoutContact();
        close();
      } catch (error) {
        submit.disabled = false;
        submit.textContent = "QUIERO SER PARTE ☆";
        alert("No pudimos guardar tus datos. Intentá nuevamente.");
      }
    });
    const lastShown = Number(localStorage.getItem(CLUB_LAST_SHOWN_KEY) || 0);
    if (!lastShown || Date.now() - lastShown >= CLUB_INTERVAL_MS) {
      setTimeout(() => {
        if (!widgetConfig.club || !document.querySelector("#threee-club-overlay")) return;
        localStorage.setItem(CLUB_LAST_SHOWN_KEY, String(Date.now()));
        overlay.classList.add("open");
        overlay.querySelector("#threee-club-phone").focus({preventScroll:true});
      }, 5000);
    }
  }

  function openCart() {
    fillCheckoutContact();showCartStep(1);
    if(cart.length)trackRecovery("checkout_started");
    document.querySelector("#threee-cart-overlay")?.classList.add("open");renderCart();
  }

  function closeCart() {
    document.querySelector("#threee-cart-overlay")?.classList.remove("open");
  }

  function showCartStep(step){
    document.querySelector("#threee-cart-step-one").hidden=step!==1;
    document.querySelector("#threee-cart-step-two").hidden=step!==2;
    document.querySelector("#threee-order-success").hidden=true;
    document.querySelector("#threee-cart-title").textContent=step===1?"Mi carrito":"Pago y envío";
    document.querySelector("#threee-cart-subtitle").textContent=step===1?"Revisá tus prendas antes de continuar.":"Completá los últimos datos para enviar tu pedido.";
  }
  function goToCheckout(){
    const source=document.querySelector("#threee-contact-form");
    if(!cart.length){alert("Tu carrito está vacío.");return;}
    if(!source.reportValidity())return;
    const data=new FormData(source),form=document.querySelector("#threee-checkout");
    form.elements.customerName.value=String(data.get("customerName")||"");
    form.elements.customerPhone.value=String(data.get("customerPhone")||"");
    form.elements.recoveryConsent.checked=source.elements.recoveryConsent.checked;
    showCartStep(2);renderCart();
  }
  function renderCart(){
    const itemsEl=document.querySelector("#threee-cart-items"),summaryEl=document.querySelector("#threee-cart-summary"),checkoutSummary=document.querySelector("#threee-checkout-summary");
    if(!itemsEl||!summaryEl)return;
    if(!cart.length){itemsEl.innerHTML='<div class="threee-empty">Tu carrito está vacío.<br>Agregá prendas del catálogo para armar tu pedido.</div>';summaryEl.innerHTML="";if(checkoutSummary)checkoutSummary.innerHTML="";return;}
    itemsEl.innerHTML=cart.map(item=>'<div class="threee-line">'+(item.image?'<img src="'+escapeHtml(window.threeeImageUrl?window.threeeImageUrl(item.image,240,76):item.image)+'" data-threee-original-src="'+escapeHtml(item.image)+'" '+(window.threeeImageUrl&&window.threeeImageUrl(item.image,240,76)!==item.image?'data-threee-optimized="1" ':'')+'loading="lazy" decoding="async" alt="">':"")+'<div class="threee-details"><strong>'+escapeHtml(item.name)+'</strong><div class="threee-muted">Talle: '+escapeHtml(item.size)+' · Cantidad: '+item.quantity+'</div><div class="threee-price-card">Tarjeta: <strong>'+formatMoney(installmentInfo(item).cardTotal*item.quantity)+'</strong> · '+installmentInfo(item).count+' cuotas</div><div class="threee-price-transfer">Transferencia / efectivo: <strong>'+formatMoney((Number(item.transferPrice)||0)*item.quantity)+'</strong></div><div class="threee-qty"><button type="button" data-cart-action="minus" data-id="'+escapeHtml(cartKey(item))+'">−</button><span>'+item.quantity+'</span><button type="button" data-cart-action="plus" data-id="'+escapeHtml(cartKey(item))+'">+</button><button type="button" data-cart-action="remove" data-id="'+escapeHtml(cartKey(item))+'" style="margin-left:auto">Quitar</button></div></div></div>').join("");
    const card=calculatePromotion("card"),transfer=calculatePromotion("transfer");
    const totals='<div class="threee-total"><span>Total en cuotas</span><span>'+formatMoney(card.total)+'</span></div><div class="threee-muted" style="text-align:right">3 cuotas sin interés</div><div class="threee-total"><span>Transferencia / efectivo</span><span>'+formatMoney(transfer.total)+'</span></div>';
    summaryEl.innerHTML=totals;
    const payment=document.querySelector('#threee-checkout [name="payment"]')?.value||"",selected=payment?calculatePromotion(payment):null;
    if(checkoutSummary)checkoutSummary.innerHTML=totals+(selected?'<div class="threee-total" style="color:#6d42d8"><span>Total según tu pago</span><span>'+formatMoney(selected.total)+'</span></div>':'<p class="threee-muted">Elegí un medio de pago para ver el total final.</p>')+(selected?.chosen.length?'<p class="threee-muted" style="color:#18834a">Beneficio: '+selected.chosen.map(x=>escapeHtml(x.promo.name)).join(", ")+'</p>':"")+(selected?.couponMessage?'<p class="threee-muted">'+escapeHtml(selected.couponMessage)+'</p>':"");
    const benefit=document.querySelector("#threee-payment-benefit");
    if(benefit)benefit.textContent=payment==="card"?"Tarjeta / Mercado Pago: 3 cuotas sin interés.":payment==="transfer"?"Transferencia: 20% de descuento.":payment==="cash"?"Efectivo: 20% de descuento.":"Elegí un medio para ver sus beneficios.";
    const delivery=document.querySelector('#threee-checkout [name="delivery"]')?.value||"";
    const shipping=document.querySelector("#threee-shipping-fields");
    if(shipping)shipping.hidden=delivery!=="shipping";
    const city=document.querySelector('#threee-checkout [name="city"]');if(city)city.required=true;
    ["province","address"].forEach(name=>{const el=document.querySelector('#threee-checkout [name="'+name+'"]');if(el)el.required=delivery==="shipping";});
    itemsEl.querySelectorAll("[data-cart-action]").forEach(button=>button.addEventListener("click",()=>{const id=button.dataset.id,action=button.dataset.cartAction;if(action==="plus")changeQuantity(id,1);if(action==="minus")changeQuantity(id,-1);if(action==="remove"){cart=cart.filter(item=>cartKey(item)!==id);saveCart();renderCart();}}));
  }

  async function submitOrder(event){
    event.preventDefault();
    if(!cart.length){alert("Tu carrito está vacío.");return;}
    const form=event.currentTarget;if(!form.reportValidity())return;
    const data=new FormData(form),paymentMethod=String(data.get("payment")||""),finalResult=calculatePromotion(paymentMethod);
    if(appliedCoupon&&finalResult.couponMessage.startsWith("El cupón no es válido")){alert(finalResult.couponMessage);return;}
    const cardResult=calculatePromotion("card"),transferResult=calculatePromotion("transfer"),delivery=String(data.get("delivery")||"");
    const payload={
      items:cart.map(item=>({product_id:Number(item.id)||null,name:item.name,category:item.category,size:item.size,quantity:item.quantity,image:item.image||"",installment_text:item.installmentText,card_unit_total:installmentInfo(item).cardTotal,card_total:installmentInfo(item).cardTotal*item.quantity,transfer_unit_total:Number(item.transferPrice)||0,transfer_total:(Number(item.transferPrice)||0)*item.quantity})),
      customer_name:cleanText(data.get("customerName")),customer_phone:cleanText(data.get("customerPhone")),
      city:cleanText(data.get("city")||data.get("province")),delivery_method:delivery,
      address:delivery==="shipping"?[data.get("address"),data.get("city"),data.get("province"),data.get("postalCode")].filter(Boolean).join(", "):"",
      payment_method:paymentMethod,coupon_code:appliedCoupon||null,card_total:cardResult.total,transfer_total:transferResult.total,
      final_total:finalResult.total,discount_total:finalResult.discount,promotion_names:finalResult.chosen.map(x=>x.promo.name),notes:cleanText(data.get("notes"))
    };
    const button=document.querySelector("#threee-submit-order");button.disabled=true;button.textContent="Enviando pedido…";
    try{
      const response=await fetch("https://pwiakszymoicfqxvkchm.supabase.co/functions/v1/threee-submit-order",{method:"POST",headers:{apikey:RECOVERY_API_KEY,Authorization:"Bearer "+RECOVERY_API_KEY,"Content-Type":"application/json",Prefer:"return=representation"},body:JSON.stringify(payload)});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(result?.error||result?.details||"No pudimos registrar tu pedido. Revisá los datos e intentá nuevamente.");
      const order=result?.order||result?.[0];if(!order?.order_number)throw new Error("No pudimos obtener el número del pedido.");
      const orderCode="3E-"+new Date().getFullYear()+"-"+String(order.order_number).padStart(6,"0");
      const recoveryContact={contact_opt_in:form.elements.recoveryConsent.checked,customer_name:payload.customer_name,customer_phone:payload.customer_phone};
      trackRecovery("checkout_submitted",recoveryContact).finally(()=>{localStorage.removeItem(RECOVERY_SESSION_KEY);localStorage.removeItem(RECOVERY_STARTED_KEY);});
      cart=[];appliedCoupon="";saveCart();updateCartBadge();renderCart();form.reset();document.querySelector("#threee-contact-form").reset();
      const message="Hola 3Estrellas, realicé el pedido "+orderCode+". Quisiera coordinar los próximos pasos.";
      const wa="https://wa.me/"+whatsappNumber+"?text="+encodeURIComponent(message);
      document.querySelector("#threee-cart-step-one").hidden=true;document.querySelector("#threee-cart-step-two").hidden=true;
      const success=document.querySelector("#threee-order-success");success.hidden=false;success.className="threee-success";
      success.innerHTML='<div style="font-size:42px;color:#22a06b">✓</div><h2>¡Pedido realizado con éxito!</h2><p class="threee-muted">Alguien de 3Estrellas se contactará con vos para confirmar disponibilidad, envío y pago. También podés avisarnos por WhatsApp.</p><div class="threee-order-number">'+escapeHtml(orderCode)+'</div><button type="button" id="threee-copy-order" class="threee-secondary" style="width:100%;padding:13px;margin-bottom:9px">Copiar número de pedido</button><a href="'+wa+'" target="_blank" rel="noopener noreferrer" class="threee-primary" style="display:block;text-decoration:none;text-align:center;padding:14px">Avisar por WhatsApp</a><button type="button" id="threee-success-close" class="threee-secondary" style="width:100%;padding:13px;margin-top:9px">Volver a la tienda</button>';
      document.querySelector("#threee-copy-order").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(orderCode);document.querySelector("#threee-copy-order").textContent="¡Número copiado!";}catch(_){window.prompt("Copiá tu número de pedido:",orderCode);}});
      document.querySelector("#threee-success-close").addEventListener("click",closeCart);
      document.querySelector("#threee-cart-title").textContent="Pedido registrado";
      document.querySelector("#threee-cart-subtitle").textContent="Guardá tu número de pedido.";
    }catch(error){alert(error.message||"No pudimos enviar el pedido.");button.disabled=false;button.textContent="Enviar pedido";}
  }

  let recoveryRestoreInProgress = false;
  async function restoreRecoveryCartFromLink() {
    const pageUrl = new URL(location.href);
    const recoveryId = pageUrl.searchParams.get("recuperar");
    if (!recoveryId || recoveryRestoreInProgress) return;
    const cards = Array.from(document.querySelectorAll(".product"));
    if (!cards.length) return;
    recoveryRestoreInProgress = true;
    try {
      const response = await fetch(RECOVERY_ENDPOINT + "?session_id=" + encodeURIComponent(recoveryId), {
        method: "GET",
        headers: { "apikey": RECOVERY_API_KEY },
        cache: "no-store"
      });
      if (!response.ok) throw new Error("El enlace venció o el carrito ya no está disponible.");
      const data = await response.json();
      const restored = [];
      (Array.isArray(data.cart_items) ? data.cart_items : []).forEach(saved => {
        const card = cards.find(node => String(node.dataset.productId) === String(saved.id));
        if (!card) return;
        const product = getProductFromCard(card);
        const size = cleanText(saved.size);
        const available = Math.max(0, Number(product.sizeStock?.[size]) || 0);
        if (!available) return;
        restored.push({
          ...product,
          size,
          maxStock: available,
          quantity: Math.min(available, Math.max(1, Math.floor(Number(saved.quantity) || 1)))
        });
      });
      if (!restored.length) throw new Error("Las prendas de ese carrito ya no están disponibles.");
      cart = restored;
      cartUpdatedAt = Date.now();
      localStorage.setItem(STORAGE_KEY, JSON.stringify({items:cart,updatedAt:cartUpdatedAt}));
      scheduleCartExpiry();
      localStorage.setItem(RECOVERY_SESSION_KEY, recoveryId);
      localStorage.setItem(RECOVERY_STARTED_KEY, recoveryId);
      pageUrl.searchParams.delete("recuperar");
      history.replaceState({}, "", pageUrl.pathname + pageUrl.search + pageUrl.hash);
      updateCartBadge();
      renderCart();
      openCart();
    } catch (error) {
      console.warn("No se pudo recuperar el carrito.", error);
      pageUrl.searchParams.delete("recuperar");
      history.replaceState({}, "", pageUrl.pathname + pageUrl.search + pageUrl.hash);
      alert(error.message || "No pudimos recuperar ese carrito. Volvé al catálogo para armar uno nuevo.");
    }
  }

  let widgetConfig = {cart:true,club:true,whatsapp:true};
  async function loadWidgetConfig() {
    try {
      const response = await fetch("https://pwiakszymoicfqxvkchm.supabase.co/rest/v1/storefront_settings?id=eq.widgets&select=settings", {
        headers:{apikey:RECOVERY_API_KEY,Authorization:"Bearer "+RECOVERY_API_KEY}
      });
      if(!response.ok) return;
      const rows=await response.json();
      if(rows[0]?.settings) widgetConfig={...widgetConfig,...rows[0].settings};
      const cartButton=document.querySelector("#threee-cart-button");
      const clubOverlay=document.querySelector("#threee-club-overlay");
      const whatsappButton=document.querySelector("#threee-whatsapp-float");
      if(cartButton) cartButton.style.display=widgetConfig.cart===false?"none":"";
      if(clubOverlay && widgetConfig.club===false) clubOverlay.classList.remove("open");
      if(whatsappButton) whatsappButton.style.display=widgetConfig.whatsapp===false?"none":"";
    } catch(error) {
      console.warn("No se pudieron cargar las preferencias de widgets.",error);
    }
  }

  function start() {
    scheduleCartExpiry();
    createInterface();
    loadWidgetConfig();
    loadPromotions().then(renderCart);
    scanProducts();
    document.addEventListener("click", event => {
      const addButton = event.target.closest(".threee-add");
      if (!addButton) return;
      const card = addButton.closest(".product");
      if (card) addProduct(card);
    });
    // Alta directa desde la ficha: no depende de que exista el botón auxiliar de la tarjeta.
    document.addEventListener("threee:add-to-cart", event => {
      const card = event.detail?.productCard;
      const size = String(event.detail?.size || "").trim();
      if (!card || !size || !card.classList.contains("product")) return;
      card.dataset.selectedSize = size;
      addProduct(card);
    });
    const catalog = document.querySelector("#catalog");
    if (catalog) {
      // Procesar solo tarjetas nuevas, sin volver a recorrer todo el catálogo en cada cambio.
      new MutationObserver(records => {
        records.forEach(record => record.addedNodes.forEach(node => {
          if (node.nodeType !== 1) return;
          if (node.matches?.(".product")) addButtonToCard(node);
          scanProducts(node);
        }));
        restoreRecoveryCartFromLink();
      }).observe(catalog, { childList: true, subtree: true });
    }
    // También vuelve a transformar tarjetas después de que Supabase cargue.
    setTimeout(() => { scanProducts(); restoreRecoveryCartFromLink(); }, 450);
    updateCartBadge();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
