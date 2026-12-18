"use client";

import { useMemo, useState } from "react";
import {
  AGENT_FIRST_NAMES,
  ANY_AGENT_LABEL,
  OTHER_AGENT_LABEL,
} from "@/lib/agent-names";
import {
  CATALOG,
  MANUFACTURERS,
  formatMoney,
  unitPriceFor,
  type CatalogRouter,
  type PricingScenario,
} from "@/lib/catalog";
import type { PublicOrderConfirmation, ShippingOption } from "@/lib/order-types";

type CartLine = { id: string; quantity: number };
type TierFilter = "all" | "free" | "paid";

const NEXT_STEPS =
  "Your order request has been sent to twenty7 Tech. Your agent will confirm the order and send you the device details.";

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `vzr-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function emptyForm() {
  return {
    verizonRepName: "",
    verizonRepEmail: "",
    verizonRepPhone: "",
    agentSelection: ANY_AGENT_LABEL,
    agentOtherName: "",
    company: "",
    contactName: "",
    customerEmail: "",
    customerPhone: "",
    firstName: "",
    lastName: "",
    street: "",
    line2: "",
    city: "",
    state: "",
    zip: "",
    country: "US",
    shippingOption: "FREE" as ShippingOption,
    notes: "",
  };
}

export function OrderApp() {
  const [tier, setTier] = useState<TierFilter>("all");
  const [manufacturer, setManufacturer] = useState("all");
  const [query, setQuery] = useState("");
  const [scenario, setScenario] = useState<PricingScenario>("Primary");
  const [recommendRouter, setRecommendRouter] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<PublicOrderConfirmation | null>(null);

  const visibleRouters = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return CATALOG.filter((router) => {
      if (tier !== "all" && router.tier !== tier) return false;
      if (manufacturer !== "all" && router.manufacturer !== manufacturer) return false;
      if (!needle) return true;
      const haystack = [
        router.displayName,
        router.manufacturer,
        router.model,
        router.category,
        ...router.badges,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [tier, manufacturer, query]);

  const cartDetails = useMemo(() => {
    return cart
      .map((line) => {
        const router = CATALOG.find((entry) => entry.id === line.id);
        if (!router) return null;
        const unitPrice = unitPriceFor(router, scenario);
        return { line, router, unitPrice };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [cart, scenario]);

  const hardwareSubtotal = cartDetails.reduce((sum, entry) => {
    if (entry.unitPrice === null) return sum;
    return sum + entry.unitPrice * entry.line.quantity;
  }, 0);
  const shippingCost = form.shippingOption === "OVERNIGHT" ? 40 : 0;
  const orderTotal = hardwareSubtotal + shippingCost;
  const hasPaid = cartDetails.some((entry) => entry.router.tier === "paid");
  const unavailableBackup = cartDetails.some((entry) => entry.unitPrice === null);

  function updateForm<K extends keyof ReturnType<typeof emptyForm>>(
    key: K,
    value: ReturnType<typeof emptyForm>[K],
  ) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function addRouter(router: CatalogRouter) {
    const price = unitPriceFor(router, scenario);
    if (price === null) return;
    setCart((current) => {
      const existing = current.find((line) => line.id === router.id);
      if (!existing) return [...current, { id: router.id, quantity: 1 }];
      return current.map((line) =>
        line.id === router.id
          ? { ...line, quantity: Math.min(20, line.quantity + 1) }
          : line,
      );
    });
  }

  function setQuantity(id: string, quantity: number) {
    setCart((current) => {
      if (quantity <= 0) return current.filter((line) => line.id !== id);
      return current.map((line) =>
        line.id === id ? { ...line, quantity: Math.min(20, quantity) } : line,
      );
    });
  }

  function resetOrder() {
    setCart([]);
    setRecommendRouter(false);
    setForm(emptyForm());
    setScenario("Primary");
    setTier("all");
    setManufacturer("all");
    setQuery("");
    setError("");
    setConfirmation(null);
    setIdempotencyKey(newIdempotencyKey());
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function reportError(message: string, fieldId?: string) {
    setError(message);
    window.setTimeout(() => {
      const field = fieldId ? document.getElementById(fieldId) : null;
      const target = field ?? document.getElementById("order-error");
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
      if (field instanceof HTMLElement) field.focus({ preventScroll: true });
    }, 0);
  }

  async function submitOrder() {
    setError("");
    if (unavailableBackup) {
      reportError("Remove routers that are not offered for Backup / Failover, or switch back to Primary Internet.");
      return;
    }
    if (cart.length === 0 && !recommendRouter) {
      reportError("Add at least one router, or choose “Not sure — recommend a router.”");
      return;
    }
    if (!form.verizonRepName.trim()) {
      reportError("Verizon rep name is required.", "rep-name");
      return;
    }
    if (!form.verizonRepEmail.trim()) {
      reportError("Verizon rep email is required.", "rep-email");
      return;
    }
    if (!form.company.trim()) {
      reportError("Company name is required.", "company");
      return;
    }
    if (hasPaid && !form.customerEmail.trim()) {
      reportError("Customer email is required when paid routers are included so twenty7 Tech can send the invoice.", "customer-email");
      return;
    }
    if (!form.firstName.trim()) {
      reportError("Shipping first name is required.", "ship-first");
      return;
    }
    if (!form.lastName.trim()) {
      reportError("Shipping last name is required.", "ship-last");
      return;
    }
    if (!form.street.trim()) {
      reportError("Street address is required.", "street");
      return;
    }
    if (!form.city.trim()) {
      reportError("City is required.", "city");
      return;
    }
    if (!form.state.trim()) {
      reportError("State is required.", "state");
      return;
    }
    if (!form.zip.trim()) {
      reportError("ZIP is required.", "zip");
      return;
    }
    if (recommendRouter && cart.length === 0 && !form.notes.trim()) {
      reportError("Tell us what the customer needs so twenty7 Tech can recommend a router.", "notes");
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          idempotencyKey,
          pricingScenario: scenario,
          recommendRouter,
          items: cart,
          agentSelection: form.agentSelection,
          agentOtherName: form.agentOtherName,
          verizonRep: {
            name: form.verizonRepName,
            email: form.verizonRepEmail,
            phone: form.verizonRepPhone,
          },
          customer: {
            company: form.company,
            contactName: form.contactName,
            email: form.customerEmail,
            phone: form.customerPhone,
          },
          shippingAddress: {
            firstName: form.firstName,
            lastName: form.lastName,
            street: form.street,
            line2: form.line2,
            city: form.city,
            state: form.state,
            zip: form.zip,
            country: form.country || "US",
          },
          shippingOption: form.shippingOption,
          notes: form.notes,
        }),
      });
      const data = (await response.json()) as PublicOrderConfirmation & { error?: string };
      if (!response.ok) {
        throw new Error(data.error || "The order could not be submitted.");
      }
      setConfirmation(data);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      reportError(err instanceof Error ? err.message : "The order could not be submitted.");
    } finally {
      setSubmitting(false);
    }
  }

  if (confirmation) {
    return (
      <main className="page">
        <header className="hero">
          <p className="eyebrow">Verizon reps · Order request</p>
          <h1>twenty7 Tech</h1>
          <p>Your router request is in. Keep this reference ID for follow-up.</p>
        </header>
        <section className="card confirm" style={{ marginTop: 18 }}>
          <p className="eyebrow" style={{ color: "#8a6a1f" }}>
            Request received
          </p>
          <h2>Order confirmation</h2>
          <p className="ref">{confirmation.requestId}</p>
          <p>{confirmation.nextSteps || NEXT_STEPS}</p>
          <p>
            <strong>Assigned agent:</strong> {confirmation.assignedAgent.name}
          </p>
          <p>
            <strong>Company:</strong> {confirmation.customer.company}
          </p>
          <div className="summary-list">
            {confirmation.items.map((item) => (
              <div className="summary-item" key={`${item.manufacturer}-${item.model}-${item.tier}`}>
                <div>
                  <strong>
                    {item.quantity} × {item.displayName}
                  </strong>{" "}
                  <span className={`tag ${item.tier}`}>{item.tier === "free" ? "Free" : "Paid"}</span>
                </div>
                <div className="meta">
                  {item.manufacturer}
                  {item.pricingScenario ? ` · ${item.pricingScenario}` : ""} ·{" "}
                  {formatMoney(item.lineTotal)}
                </div>
              </div>
            ))}
            {confirmation.recommendRouter ? (
              <p className="hint">twenty7 Tech will recommend a router based on your notes.</p>
            ) : null}
          </div>
          <div className="totals">
            <div>
              <span>Hardware</span>
              <span>{formatMoney(confirmation.hardwareSubtotal)}</span>
            </div>
            <div>
              <span>
                Shipping · {confirmation.shippingOption === "OVERNIGHT" ? "Overnight" : "Standard"}
              </span>
              <span>{formatMoney(confirmation.shippingCost)}</span>
            </div>
            <div className="grand">
              <span>Total</span>
              <span>{formatMoney(confirmation.orderTotal)}</span>
            </div>
          </div>
          <p className="meta">
            Ship to {confirmation.shippingAddress.firstName} {confirmation.shippingAddress.lastName},{" "}
            {confirmation.shippingAddress.street}
            {confirmation.shippingAddress.line2 ? `, ${confirmation.shippingAddress.line2}` : ""},{" "}
            {confirmation.shippingAddress.city}, {confirmation.shippingAddress.state}{" "}
            {confirmation.shippingAddress.zip}, {confirmation.shippingAddress.country}
          </p>
          <button className="primary" type="button" onClick={resetOrder}>
            Place another order
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="page">
      <header className="hero">
        <p className="eyebrow">Verizon reps · Free and paid routers</p>
        <h1>twenty7 Tech</h1>
        <p>
          Choose the router or routers your customer needs, add shipping details, and send the
          request. twenty7 Tech confirms the order and sends the device details back to you.
        </p>
      </header>

      <div className="layout">
        <div className="stack">
          <section className="card">
            <h2>1. Choose routers</h2>
            <p className="lede">
              Filter by free or paid hardware, search by model, or ask twenty7 Tech to recommend a
              router if you are not sure.
            </p>
            <div className="toolbar">
              <div className="tabs" role="tablist" aria-label="Router type">
                {(
                  [
                    ["all", "All Routers"],
                    ["free", "Free Routers ($0)"],
                    ["paid", "Paid Routers"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    className={`tab ${tier === value ? "active" : ""}`}
                    type="button"
                    onClick={() => setTier(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="search-row">
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search routers, brands, or use cases"
                  aria-label="Search routers"
                />
                <select
                  value={manufacturer}
                  onChange={(event) => setManufacturer(event.target.value)}
                  aria-label="Filter by manufacturer"
                >
                  <option value="all">All manufacturers</option>
                  {MANUFACTURERS.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
              {tier !== "free" ? (
                <div>
                  <p className="hint" style={{ marginBottom: 8 }}>
                    Paid router pricing depends on how the customer will use the Verizon line.
                  </p>
                  <div className="scenario">
                    <button
                      className={`chip ${scenario === "Primary" ? "active" : ""}`}
                      type="button"
                      onClick={() => setScenario("Primary")}
                    >
                      Primary Internet
                    </button>
                    <button
                      className={`chip ${scenario === "Backup" ? "active" : ""}`}
                      type="button"
                      onClick={() => setScenario("Backup")}
                    >
                      Backup / Failover
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="router-grid">
              {visibleRouters.map((router) => {
                const price = unitPriceFor(router, scenario);
                const unavailable = price === null;
                return (
                  <article
                    className={`router ${unavailable ? "unavailable" : ""}`}
                    key={router.id}
                  >
                    <div className="router-top">
                      <div>
                        <h3>{router.displayName}</h3>
                        <div className="meta">
                          {router.manufacturer} · {router.category}
                        </div>
                      </div>
                      <span className={`tag ${router.tier}`}>
                        {router.tier === "free" ? "Free" : "Paid"}
                      </span>
                    </div>
                    <div className="badges">
                      {router.badges.map((badge) => (
                        <span className="badge" key={badge}>
                          {badge}
                        </span>
                      ))}
                    </div>
                    <div>
                      {router.msrp !== null ? (
                        <div className="msrp">MSRP {formatMoney(router.msrp)}</div>
                      ) : null}
                      <div className="price">
                        {unavailable ? "Primary only" : formatMoney(price ?? 0)}
                      </div>
                      {router.tier === "paid" && price === 0 ? (
                        <div className="price-note">
                          No charge on {scenario === "Primary" ? "Primary Internet" : "Backup / Failover"}
                        </div>
                      ) : null}
                    </div>
                    <button
                      className="primary"
                      type="button"
                      disabled={unavailable}
                      onClick={() => addRouter(router)}
                    >
                      {unavailable ? "Not offered for Backup" : "Add to order"}
                    </button>
                  </article>
                );
              })}
            </div>
            {visibleRouters.length === 0 ? (
              <p className="hint">No routers match those filters.</p>
            ) : null}

            <label className="helper">
              <input
                type="checkbox"
                checked={recommendRouter}
                onChange={(event) => setRecommendRouter(event.target.checked)}
              />
              <span>
                <strong>Not sure — recommend a router</strong>
                <br />
                twenty7 Tech can pick the model. Describe the site, coverage, and whether this is
                primary internet or backup in Order Notes.
              </span>
            </label>
          </section>

          <section className="card">
            <h2>2. Verizon rep and twenty7 Tech agent</h2>
            <p className="lede">Tell us who to contact, and optionally who your twenty7 Tech agent is.</p>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="rep-name">Verizon Rep Name</label>
                <input
                  id="rep-name"
                  value={form.verizonRepName}
                  onChange={(event) => updateForm("verizonRepName", event.target.value)}
                  autoComplete="name"
                />
              </div>
              <div className="field">
                <label htmlFor="rep-email">Verizon Rep Email</label>
                <input
                  id="rep-email"
                  type="email"
                  value={form.verizonRepEmail}
                  onChange={(event) => updateForm("verizonRepEmail", event.target.value)}
                  autoComplete="email"
                />
              </div>
              <div className="field">
                <label htmlFor="rep-phone">
                  Verizon Rep Phone <span className="optional">(optional)</span>
                </label>
                <input
                  id="rep-phone"
                  value={form.verizonRepPhone}
                  onChange={(event) => updateForm("verizonRepPhone", event.target.value)}
                  autoComplete="tel"
                />
              </div>
              <div className="field">
                <label htmlFor="agent">
                  Your twenty7 Tech Agent <span className="optional">(optional)</span>
                </label>
                <select
                  id="agent"
                  value={form.agentSelection}
                  onChange={(event) => updateForm("agentSelection", event.target.value)}
                >
                  <option value={ANY_AGENT_LABEL}>{ANY_AGENT_LABEL}</option>
                  {AGENT_FIRST_NAMES.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                  <option value={OTHER_AGENT_LABEL}>{OTHER_AGENT_LABEL}</option>
                </select>
              </div>
              {form.agentSelection === OTHER_AGENT_LABEL ? (
                <div className="field full">
                  <label htmlFor="agent-other">Agent name</label>
                  <input
                    id="agent-other"
                    value={form.agentOtherName}
                    onChange={(event) => updateForm("agentOtherName", event.target.value)}
                    placeholder="First name"
                  />
                </div>
              ) : null}
            </div>
          </section>

          <section className="card">
            <h2>3. Customer and shipping</h2>
            <p className="lede">
              Company name is required. Customer email is required when the order includes paid
              routers.
            </p>
            <div className="form-grid">
              <div className="field full">
                <label htmlFor="company">Business / Company Name</label>
                <input
                  id="company"
                  value={form.company}
                  onChange={(event) => updateForm("company", event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="contact-name">
                  Customer Contact Name <span className="optional">(optional)</span>
                </label>
                <input
                  id="contact-name"
                  value={form.contactName}
                  onChange={(event) => updateForm("contactName", event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="customer-email">
                  Customer Contact Email{" "}
                  <span className="optional">{hasPaid ? "(required for paid routers)" : "(optional)"}</span>
                </label>
                <input
                  id="customer-email"
                  type="email"
                  value={form.customerEmail}
                  onChange={(event) => updateForm("customerEmail", event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="customer-phone">
                  Customer Phone <span className="optional">(optional)</span>
                </label>
                <input
                  id="customer-phone"
                  value={form.customerPhone}
                  onChange={(event) => updateForm("customerPhone", event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="ship-first">Shipping First Name</label>
                <input
                  id="ship-first"
                  value={form.firstName}
                  onChange={(event) => updateForm("firstName", event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="ship-last">Shipping Last Name</label>
                <input
                  id="ship-last"
                  value={form.lastName}
                  onChange={(event) => updateForm("lastName", event.target.value)}
                />
              </div>
              <div className="field full">
                <label htmlFor="street">Street Address</label>
                <input
                  id="street"
                  value={form.street}
                  onChange={(event) => updateForm("street", event.target.value)}
                />
              </div>
              <div className="field full">
                <label htmlFor="line2">
                  Address Line 2 <span className="optional">(optional)</span>
                </label>
                <input
                  id="line2"
                  value={form.line2}
                  onChange={(event) => updateForm("line2", event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="city">City</label>
                <input
                  id="city"
                  value={form.city}
                  onChange={(event) => updateForm("city", event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="state">State</label>
                <input
                  id="state"
                  value={form.state}
                  onChange={(event) => updateForm("state", event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="zip">ZIP</label>
                <input
                  id="zip"
                  value={form.zip}
                  onChange={(event) => updateForm("zip", event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="country">Country</label>
                <input
                  id="country"
                  value={form.country}
                  onChange={(event) => updateForm("country", event.target.value)}
                />
              </div>
              <div className="field full">
                <label>Shipping Speed</label>
                <div className="scenario">
                  <button
                    className={`chip ${form.shippingOption === "FREE" ? "active" : ""}`}
                    type="button"
                    onClick={() => updateForm("shippingOption", "FREE")}
                  >
                    Free Standard Shipping ($0)
                  </button>
                  <button
                    className={`chip ${form.shippingOption === "OVERNIGHT" ? "active" : ""}`}
                    type="button"
                    onClick={() => updateForm("shippingOption", "OVERNIGHT")}
                  >
                    Overnight Next Business Day ($40)
                  </button>
                </div>
              </div>
              <div className="field full">
                <label htmlFor="notes">
                  Order Notes <span className="optional">(optional)</span>
                </label>
                <textarea
                  id="notes"
                  rows={4}
                  value={form.notes}
                  onChange={(event) => updateForm("notes", event.target.value)}
                  placeholder={
                    recommendRouter
                      ? "Describe the customer site, coverage, and whether this is primary internet or backup."
                      : "Any details twenty7 Tech should know before confirming the order."
                  }
                />
              </div>
            </div>
          </section>
        </div>

        <aside className="card summary">
          <h2>Order summary</h2>
          <p className="lede">Live hardware subtotal with Free and Paid tags.</p>
          {error ? (
            <p className="error" id="order-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="summary-list">
            {cartDetails.length === 0 ? (
              <p className="hint">
                {recommendRouter
                  ? "No routers selected. twenty7 Tech will recommend a model."
                  : "Add one or more routers to get started."}
              </p>
            ) : (
              cartDetails.map(({ line, router, unitPrice }) => (
                <div className="summary-item" key={router.id}>
                  <div>
                    <strong>{router.displayName}</strong>{" "}
                    <span className={`tag ${router.tier}`}>
                      {router.tier === "free" ? "Free" : "Paid"}
                    </span>
                  </div>
                  <div className="meta">
                    {unitPrice === null
                      ? "Not offered for Backup / Failover"
                      : `${formatMoney(unitPrice)} each`}
                  </div>
                  <div className="qty">
                    <button type="button" onClick={() => setQuantity(router.id, line.quantity - 1)}>
                      −
                    </button>
                    <span>{line.quantity}</span>
                    <button type="button" onClick={() => setQuantity(router.id, line.quantity + 1)}>
                      +
                    </button>
                    <button className="ghost" type="button" onClick={() => setQuantity(router.id, 0)}>
                      Remove
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
          {recommendRouter ? (
            <p className="hint">Recommendation requested.</p>
          ) : null}
          <div className="totals">
            <div>
              <span>Hardware</span>
              <span>{formatMoney(hardwareSubtotal)}</span>
            </div>
            <div>
              <span>Shipping</span>
              <span>{formatMoney(shippingCost)}</span>
            </div>
            <div className="grand">
              <span>Total</span>
              <span>{formatMoney(orderTotal)}</span>
            </div>
          </div>
          <button
            className="primary"
            type="button"
            style={{ width: "100%" }}
            disabled={submitting}
            onClick={submitOrder}
          >
            {submitting ? "Submitting…" : "Submit order request"}
          </button>
        </aside>
      </div>

      <p className="footer">twenty7 Tech · Verizon rep router requests</p>

      <div className="mobile-bar">
        {error ? (
          <p className="error mobile-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="bar-main">
          <div>
            <strong>{formatMoney(orderTotal)}</strong>
            <div className="meta">{cartDetails.length} router line{cartDetails.length === 1 ? "" : "s"}</div>
          </div>
          <button className="primary" type="button" disabled={submitting} onClick={submitOrder}>
            {submitting ? "Submitting…" : "Submit"}
          </button>
        </div>
      </div>
    </main>
  );
}
