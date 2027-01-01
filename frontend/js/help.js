(function () {
  const host = document.getElementById("guide");
  if (!host || !window.Resell) return;
  document.addEventListener("DOMContentLoaded", () => {
    window.Resell.region(host, {
      label: "Loading the guide...",
      work: async () => {
        const data = await window.Resell.api("/api/guide");
        host.innerHTML = data.html || "";
      },
    }).catch(() => {});
  });
})();
