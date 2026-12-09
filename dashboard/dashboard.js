const data = window.DASHBOARD_DATA;
let activeId = data.scenarios[0].id;

const SOURCE_BY_ID = Object.fromEntries(data.sources.map((src) => [src.id, src]));
const PRIMARY_TOOL = {
  shipments_tms: "search_shipments",
  carriers_csv: "list_carriers",
  contracts_db: "get_customer_contract",
  sop_docs: "search_sops",
  live_api: "get_live_position",
};

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const chip = (text, cls = "pill") => h("span", { class: cls, text });
const statusPill = (status) => chip(status.replace("_", " "), `pill ${status}`);
const fmt = (ts) => ts.replace("T", " ");

function callsFor(scenario, sourceId) {
  return scenario.calls.filter((c) => c.source === sourceId);
}

function sourceAllowed(scenario, sourceId) {
  const calls = callsFor(scenario, sourceId);
  return calls.length > 0 && calls.every((c) => c.allowed);
}

function blockedMessage(scenario, sourceId) {
  const denied = callsFor(scenario, sourceId).find((c) => !c.allowed);
  return denied ? denied.error : "";
}

function blockedLabel(message) {
  return message.includes("access_denied") ? "Blocked for this role" : "Needs API token";
}

function dataOf(scenario, tool) {
  const call = scenario.calls.find((c) => c.tool === tool);
  return call && call.allowed ? call.data : null;
}

function recordCount(scenario, sourceId) {
  const value = dataOf(scenario, PRIMARY_TOOL[sourceId]);
  return Array.isArray(value) ? value.length : 1;
}

function renderRoles(scenario) {
  $("roles").replaceChildren(
    ...data.scenarios.map((s) =>
      h("button", {
        type: "button",
        "aria-pressed": String(s.id === scenario.id),
        text: s.label,
        onclick: () => {
          activeId = s.id;
          render();
        },
      })
    )
  );
}

function renderMeta() {
  $("meta").textContent =
    `Dummy data as of ${data.as_of} · snapshot taken ${fmt(data.generated_at.slice(0, 16))}`;
}

function renderReach(scenario) {
  const reachable = data.sources.filter((src) => sourceAllowed(scenario, src.id));
  const blocked = data.sources.filter((src) => !sourceAllowed(scenario, src.id));
  $("reach").replaceChildren(
    h("p", {
      class: "label",
      text: `${scenario.label} · ${reachable.length} of ${data.sources.length} sources reachable`,
    }),
    h("div", { class: "row" },
      h("span", { class: "label", text: "Can read" }),
      reachable.length ? reachable.map((src) => chip(src.label)) : chip("Nothing")
    ),
    h("div", { class: "row" },
      h("span", { class: "label", text: "Blocked" }),
      blocked.length ? blocked.map((src) => chip(src.label)) : chip("None")
    )
  );
}

function kpi(value, name, tone = "") {
  return h("div", { class: `kpi ${tone}` },
    h("div", { class: "value", text: String(value) }),
    h("div", { class: "name", text: name })
  );
}

function renderKpis(scenario) {
  const box = $("kpis");
  const rows = dataOf(scenario, "search_shipments");
  const delayed = dataOf(scenario, "delayed_shipments");
  if (!rows || !delayed) {
    box.replaceChildren(h("p", { class: "hint", text: "Shipment figures need access to the TMS source." }));
    return;
  }
  const delivered = rows.filter((r) => r.status === "delivered");
  const onTime = delivered.filter((r) => r.delay_hours === 0).length;
  const holds = rows.filter((r) => ["exception", "at_customs"].includes(r.status)).length;
  const onTimeText = delivered.length ? `${Math.round((100 * onTime) / delivered.length)}%` : "–";
  box.replaceChildren(
    kpi(rows.length, "Shipments in view"),
    kpi(onTimeText, "Delivered on time"),
    kpi(delayed.length, "Running late", delayed.length ? "warn" : ""),
    kpi(holds, "Exceptions or customs holds", holds ? "bad" : "")
  );
}

function renderSources(scenario) {
  $("sources").replaceChildren(
    ...data.sources.map((src) => {
      const ok = sourceAllowed(scenario, src.id);
      const message = blockedMessage(scenario, src.id);
      const badge = ok
        ? chip(`Allowed · ${recordCount(scenario, src.id)} record(s)`, "badge ok")
        : chip(blockedLabel(message), `badge ${message.includes("access_denied") ? "bad" : "token"}`);
      return h("article", { class: "card" },
        h("div", { class: "title", text: src.label }),
        badge,
        h("p", { class: "real", text: src.real }),
        h("div", { class: "file", text: src.file }),
        ok ? null : h("p", { class: "msg", text: message })
      );
    })
  );
}

function lockedPanel(title, message) {
  return h("div", { class: "panel locked" },
    h("h3", { text: title }),
    h("span", { class: "lock", text: blockedLabel(message) }),
    h("p", { class: "why", text: message })
  );
}

function renderShipments(scenario) {
  const box = $("shipments");
  const rows = dataOf(scenario, "search_shipments");
  if (!rows) {
    box.replaceChildren(lockedPanel("Shipments", blockedMessage(scenario, "shipments_tms")));
    return;
  }
  box.replaceChildren(h("div", { class: "panel" },
    h("h3", { text: `Shipments (${rows.length})` }),
    h("div", { class: "shipments-wrap" },
      h("table", {},
        h("thead", {}, h("tr", {},
          ...["ID", "Customer", "Route", "Status", "Promised", "Delivered / ETA", "Delay"]
            .map((t) => h("th", { text: t }))
        )),
        h("tbody", {}, rows.map((r) =>
          h("tr", {},
            h("td", { class: "mono", text: r.id }),
            h("td", { text: r.customer }),
            h("td", { text: r.route }),
            h("td", {}, statusPill(r.status)),
            h("td", { class: "mono", text: fmt(r.promised) }),
            h("td", { class: "mono", text: fmt(r.eta) }),
            h("td", { class: "num" },
              r.delay_hours > 0
                ? h("span", { class: "late", text: `+${r.delay_hours} h` })
                : h("span", { class: "mono", text: "on time" }))
          )
        ))
      )
    )
  ));
}

function renderCarriers(scenario) {
  const box = $("carriers");
  const carriers = dataOf(scenario, "list_carriers");
  if (!carriers) {
    box.replaceChildren(lockedPanel("Carrier master", blockedMessage(scenario, "carriers_csv")));
    return;
  }
  box.replaceChildren(h("div", { class: "panel" },
    h("h3", { text: "Carriers" }),
    carriers.map((c) => {
      const onTime = Number(c.on_time_pct);
      const bar = h("span", {});
      bar.style.width = `${onTime}%`;
      return h("div", { style: "margin-bottom:14px" },
        h("div", {}, h("strong", { text: c.name }), " ", h("span", { class: "mono", text: `${c.modes} · ${c.regions.replace(/;/g, ", ")}` })),
        h("div", { class: "mono", text: `${onTime}% on time` }),
        h("div", { class: "bar" }, bar)
      );
    })
  ));
}

function renderContracts(scenario) {
  const box = $("contracts");
  const rows = dataOf(scenario, "get_customer_contract");
  if (!rows) {
    box.replaceChildren(lockedPanel("Rate contracts", blockedMessage(scenario, "contracts_db")));
    return;
  }
  box.replaceChildren(h("div", { class: "panel" },
    h("h3", { text: "Rate contracts · Acme" }),
    h("table", {},
      h("thead", {}, h("tr", {},
        ...["Lane", "Mode", "USD / kg", "Valid until"].map((t) => h("th", { text: t }))
      )),
      h("tbody", {}, rows.map((r) =>
        h("tr", {},
          h("td", { text: r.lane }),
          h("td", { text: r.mode }),
          h("td", { class: "num", text: Number(r.rate_usd_per_kg).toFixed(2) }),
          h("td", { class: "mono", text: r.valid_until })
        )
      ))
    )
  ));
}

function renderSops(scenario) {
  const box = $("sops");
  const docs = dataOf(scenario, "search_sops");
  if (!docs) {
    box.replaceChildren(lockedPanel("Procedures", blockedMessage(scenario, "sop_docs")));
    return;
  }
  box.replaceChildren(h("div", { class: "panel" },
    h("h3", { text: 'Procedures mentioning "hour"' }),
    docs.map((d) =>
      h("div", { class: "sop" },
        h("strong", { text: d.title }),
        " ",
        h("span", { class: "mono", text: d.document }),
        h("ul", {}, d.matches.map((line) => h("li", { text: line })))
      )
    )
  ));
}

function renderLive(scenario) {
  const box = $("live");
  const position = dataOf(scenario, "get_live_position");
  if (!position) {
    box.replaceChildren(lockedPanel("Live tracking", blockedMessage(scenario, "live_api")));
    return;
  }
  box.replaceChildren(h("div", { class: "panel" },
    h("h3", { text: `Live position · ${position.id}` }),
    h("p", { text: position.last_known_location }),
    h("p", { class: "mono", text: `Last event ${fmt(position.last_event_time)}` }),
    h("p", { class: "mono", text: position.source })
  ));
}

function renderLog(scenario) {
  $("log").replaceChildren(h("table", {},
    h("thead", {}, h("tr", {},
      ...["Tool", "Arguments", "Source", "Outcome", "Detail"].map((t) => h("th", { text: t }))
    )),
    h("tbody", {}, scenario.calls.map((c) => {
      const outcome = c.allowed
        ? h("span", { class: "outcome ok", text: "ALLOWED" })
        : h("span", { class: "outcome bad", text: "DENIED" });
      return h("tr", {},
        h("td", { class: "mono", text: c.tool }),
        h("td", { class: "args", text: JSON.stringify(c.args) }),
        h("td", { class: "mono", text: SOURCE_BY_ID[c.source].label }),
        h("td", {}, outcome),
        h("td", { class: "detail", text: c.allowed ? detailOf(c) : c.error })
      );
    }))
  ));
}

function detailOf(call) {
  if (Array.isArray(call.data)) return `${call.data.length} record(s)`;
  if (call.data && call.data.id) return `${call.data.id} at ${call.data.last_known_location}`;
  return "1 result";
}

function $(id) {
  return document.getElementById(id);
}

function render() {
  const scenario = data.scenarios.find((s) => s.id === activeId);
  renderRoles(scenario);
  renderMeta();
  renderReach(scenario);
  renderKpis(scenario);
  renderSources(scenario);
  renderShipments(scenario);
  renderCarriers(scenario);
  renderContracts(scenario);
  renderSops(scenario);
  renderLive(scenario);
  renderLog(scenario);
}

render();
