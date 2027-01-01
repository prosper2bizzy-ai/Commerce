/* Home market: categories, search, filters, and an empty shelf until an admin posts. */
(function () {
  const R = window.Resell;
  const feed = () => document.getElementById("feed");
  if (!feed()) return;

  const state = {
    categories: [],
    q: new URLSearchParams(location.search).get("q") || "",
    slug: (location.pathname.match(/^\/category\/([a-z0-9-]+)/) || [])[1] || "",
    sub: new URLSearchParams(location.search).get("sub") || "",
    sort: "newest",
    min: "",
    max: "",
    hot: false,
    fresh: false,
    offset: 0,
    next: null,
    loading: false,
  };

  function tree() {
    const parents = state.categories.filter((item) => !item.parent_id);
    return parents.map((parent) => ({
      ...parent,
      children: state.categories.filter((item) => item.parent_id === parent.id),
    }));
  }

  function current() {
    return state.categories.find((item) => item.slug === (state.sub || state.slug)) || null;
  }

  function go(slug, sub) {
    const path = slug ? `/category/${slug}` : "/";
    const params = new URLSearchParams();
    if (state.q) params.set("q", state.q);
    if (sub) params.set("sub", sub);
    location.href = params.toString() ? `${path}?${params}` : path;
  }

  function crumbs() {
    const nav = document.getElementById("crumbs");
    if (!nav) return;
    const parent = state.categories.find((item) => item.slug === state.slug && !item.parent_id)
      || state.categories.find((item) => item.id === current()?.parent_id);
    const bits = [`<a href="/">Home</a>`];
    if (parent) bits.push(`<a href="/category/${R.escape(parent.slug)}">${R.escape(parent.name)}</a>`);
    const here = current();
    if (here && here.id !== parent?.id) bits.push(`<span>${R.escape(here.name)}</span>`);
    if (!here && state.q) bits.push(`<span>Search</span>`);
    nav.innerHTML = bits.join(" / ");
  }

  function paintCats() {
    const row = document.getElementById("cat-row");
    const side = document.getElementById("sidebar");
    const groups = tree();
    if (row) {
      row.innerHTML = `<button type="button" class="${state.slug ? "" : "active"}" data-slug="">All</button>` + groups.map((group) =>
        `<button type="button" class="${group.slug === state.slug ? "active" : ""}" data-slug="${R.escape(group.slug)}">${window.icon(group.icon || "tag")} ${R.escape(group.name)}</button>`,
      ).join("");
      row.querySelectorAll("[data-slug]").forEach((btn) => btn.addEventListener("click", () => go(btn.getAttribute("data-slug"))));
    }
    if (side) {
      side.innerHTML = `<strong>Categories</strong>` + groups.map((group) => `
        <a class="${group.slug === state.slug && !state.sub ? "active" : ""}" href="/category/${R.escape(group.slug)}">${window.icon(group.icon || "tag")} ${R.escape(group.name)}</a>
        ${group.children.map((child) => `<a class="sub ${child.slug === state.sub ? "active" : ""}" href="/category/${R.escape(group.slug)}?sub=${R.escape(child.slug)}">${R.escape(child.name)}</a>`).join("")}
      `).join("");
    }
    const title = document.getElementById("feed-title");
    if (title) title.textContent = current()?.name || (state.q ? `Results for “${state.q}”` : "Browse the market");
    crumbs();
  }

  function openDrawer() {
    const drawer = document.getElementById("drawer");
    if (!drawer) return;
    const groups = tree();
    drawer.innerHTML = `<div class="sheet" role="document"><div class="row"><h2>All categories</h2><button type="button" class="icon-btn" id="close-drawer">Close</button></div>
      ${groups.map((group) => `<button type="button" class="tree-btn" data-slug="${R.escape(group.slug)}">${window.icon(group.icon || "tag")} ${R.escape(group.name)}</button>
        ${group.children.map((child) => `<button type="button" class="tree-btn sub" data-slug="${R.escape(group.slug)}" data-sub="${R.escape(child.slug)}">${R.escape(child.name)}</button>`).join("")}`).join("")}
    </div>`;
    drawer.hidden = false;
    drawer.querySelector("#close-drawer").addEventListener("click", () => { drawer.hidden = true; });
    drawer.addEventListener("click", (event) => { if (event.target === drawer) drawer.hidden = true; });
    drawer.querySelectorAll("[data-slug]").forEach((btn) => btn.addEventListener("click", () => go(btn.getAttribute("data-slug"), btn.getAttribute("data-sub") || "")));
    document.addEventListener("keydown", function esc(event) {
      if (event.key === "Escape") { drawer.hidden = true; document.removeEventListener("keydown", esc); }
    });
  }

  function card(post) {
    const node = document.createElement("article");
    node.className = "card deal";
    const img = document.createElement("div");
    if (post.image_url) {
      const image = document.createElement("img");
      image.alt = "";
      image.src = post.image_url.startsWith("http") || post.image_url.startsWith("/") ? (post.image_url.startsWith("http") ? post.image_url : `${window.VELA_API_BASE()}${post.image_url}`) : post.image_url;
      img.replaceWith(image);
      node.appendChild(image);
    } else {
      img.className = "ph";
      node.appendChild(img);
    }
    const body = document.createElement("div");
    body.className = "body";
    const title = document.createElement("strong");
    title.textContent = post.title || "Product";
    const price = document.createElement("div");
    price.className = "price";
    price.textContent = post.price != null ? R.money(post.price, post.currency) : "";
    const link = document.createElement("a");
    link.className = "btn";
    link.href = `${window.VELA_API_BASE()}/go/${post.id}`;
    link.textContent = "View products";
    body.append(title, price, link);
    node.appendChild(body);
    return node;
  }

  async function load({ more = false } = {}) {
    const host = feed();
    const moreHost = document.getElementById("more");
    if (state.loading) return;
    state.loading = true;
    const params = new URLSearchParams();
    if (state.q) params.set("q", state.q);
    if (state.slug) params.set("category", state.sub ? state.sub : state.slug);
    if (state.sub) params.set("sub", state.sub);
    if (state.min) params.set("min", state.min);
    if (state.max) params.set("max", state.max);
    if (state.hot) params.set("hot", "1");
    if (state.fresh) params.set("new", "1");
    params.set("sort", state.sort);
    params.set("offset", String(more ? state.offset : 0));
    const run = async () => {
      const data = await R.api(`/api/posts?${params}`);
      if (!more) host.replaceChildren();
      (data.posts || []).forEach((post) => host.appendChild(card(post)));
      if (!more && !(data.posts || []).length) {
        host.innerHTML = `<div class="empty"><strong>Nothing posted here yet.</strong>When an admin shares a product link, it will show up in this spot.</div>`;
      }
      state.next = data.nextOffset;
      state.offset = data.nextOffset || (data.posts || []).length;
      if (moreHost) moreHost.innerHTML = state.next != null ? `<div class="loader" role="status"><span class="spin"></span> <span>Loading more deals...</span></div>` : "";
      return data;
    };
    try {
      if (more) await run();
      else await R.region(host, { label: "Loading deals...", skeleton: true, work: run });
    } catch {
      /* region already shows Try again */
    } finally {
      state.loading = false;
    }
  }

  document.getElementById("all-cats")?.addEventListener("click", openDrawer);
  document.getElementById("filters")?.addEventListener("change", (event) => {
    const form = event.currentTarget;
    state.sort = form.sort.value;
    state.min = form.min.value;
    state.max = form.max.value;
    state.hot = form.hot.checked;
    state.fresh = form.fresh.checked;
    state.offset = 0;
    load();
  });
  const sentinel = document.getElementById("more");
  if (sentinel && "IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && state.next != null) load({ more: true });
    }).observe(sentinel);
  }

  document.addEventListener("DOMContentLoaded", async () => {
    const host = feed();
    try {
      await R.region(document.getElementById("cat-row") || host, {
        label: "Loading categories...",
        work: async () => {
          const data = await R.api("/api/categories");
          state.categories = data.categories || [];
          if (state.slug) {
            const hit = state.categories.find((item) => item.slug === state.slug);
            if (hit?.parent_id) {
              const parent = state.categories.find((item) => item.id === hit.parent_id);
              state.sub = hit.slug;
              state.slug = parent?.slug || "";
            }
          }
          paintCats();
        },
      });
    } catch {
      /* category row shows try again */
    }
    const related = document.getElementById("related");
    if (state.q && related) {
      related.innerHTML = `<span class="spin tiny" style="position:static"></span>`;
      try {
        const data = await R.api(`/api/suggest?q=${encodeURIComponent(state.q)}`);
        related.innerHTML = (data.related || []).map((item) => `<a class="chip" href="/?q=${encodeURIComponent(item)}">${R.escape(item)}</a>`).join(" ");
      } catch {
        related.innerHTML = "";
      }
    }
    load();
  });
})();
