// El panel usa un acento fijo (dirección A3 «Calma», ver styles/app.css) y ya no sigue el de Windows.
// Este módulo solo mantiene sincronizado <meta name="theme-color">: la barra de título de Chrome --app=
// toma ese color y debe ser idéntico a --bg-raw para que no aparezca una franja de otro tono.
// El endpoint /admin/api/system/accent sigue en el backend, pero el panel ya no lo consulta.

// Deben coincidir con --bg-raw (claro, oscuro) en styles/app.css y con el script de web/index.html.
const BG_LIGHT = '#f3f3f3';
const BG_DARK = '#1c1a19';

export function themeBgHex(isDark: boolean): string {
  return isDark ? BG_DARK : BG_LIGHT;
}

function isDarkEffective(): boolean {
  if (typeof document === 'undefined') return false;
  const explicit = document.documentElement.dataset.theme;
  if (explicit === 'dark') return true;
  if (explicit === 'light') return false;
  return Boolean(
    typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
}

export function syncThemeColorMeta(isDarkOverride?: boolean): void {
  if (typeof document === 'undefined') return;
  const isDark = typeof isDarkOverride === 'boolean' ? isDarkOverride : isDarkEffective();
  const metaTc = document.getElementById('meta-theme-color');
  if (metaTc) metaTc.setAttribute('content', themeBgHex(isDark));
}
