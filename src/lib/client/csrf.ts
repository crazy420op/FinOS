export function csrfToken(): string {
  const cookie = document.cookie.split(";").map(part => part.trim()).find(part => part.startsWith("finos_csrf="));
  try { return cookie ? decodeURIComponent(cookie.slice("finos_csrf=".length)) : ""; }
  catch { return ""; }
}
