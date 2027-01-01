/* API origin. Production calls the Render API. Localhost uses this same server unless vela-api is set. */
(function () {
  const PRODUCTION = "https://threevela-backend.onrender.com";
  function base() {
    try {
      const saved = localStorage.getItem("vela-api");
      if (saved != null && saved !== "") return String(saved).replace(/\/$/, "");
    } catch {
      /* private mode */
    }
    const host = location.hostname;
    if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0") return location.origin;
    return PRODUCTION;
  }
  window.VELA_API_BASE = base;
})();
