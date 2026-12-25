"use strict";

// Темна/світла тема: вибір зберігається на пристрої,
// без вибору — за системною темою телефона/комп'ютера.
(function () {
  const root = document.documentElement;
  const KEY = "op_blog_theme";

  function current() {
    return root.dataset.theme === "dark" ? "dark" : "light";
  }
  function apply(theme, save) {
    root.dataset.theme = theme;
    if (save) { try { localStorage.setItem(KEY, theme); } catch {} }
    document.querySelectorAll("[data-theme-toggle]").forEach(btn => {
      btn.textContent = theme === "dark" ? "☀️" : "🌙";
      btn.setAttribute("aria-label", theme === "dark" ? "Увімкнути світлу тему" : "Увімкнути темну тему");
      btn.title = theme === "dark" ? "Світла тема" : "Темна тема";
    });
  }

  apply(current(), false);
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-theme-toggle]"))
      apply(current() === "dark" ? "light" : "dark", true);
  });
  // Якщо користувач сам тему не вибирав — іти за системною.
  try {
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
      if (!localStorage.getItem(KEY)) apply(e.matches ? "dark" : "light", false);
    });
  } catch {}
})();
